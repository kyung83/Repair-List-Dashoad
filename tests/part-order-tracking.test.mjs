import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {DatabaseSync} from 'node:sqlite';

const read=path=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
async function sourceModule(path,prefix=''){
  const source=read(path).replace(/^import .*?;\r?\n/gm,'');
  return import(`data:text/javascript;base64,${Buffer.from(prefix+stripTypeScriptTypes(source)).toString('base64')}#${crypto.randomUUID()}`);
}
const tracking=await sourceModule('lib/part-order-tracking.ts');
const waitModule=await sourceModule('lib/shop-part-wait.ts');

function fixture(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE app_users(id INTEGER PRIMARY KEY,display_name TEXT,username TEXT);
    CREATE TABLE equipment(id INTEGER PRIMARY KEY,unit TEXT,current_yard TEXT);
    CREATE TABLE repairs(id INTEGER PRIMARY KEY,equipment_id INTEGER,technician_id INTEGER,status TEXT,location TEXT,parts_text TEXT,updated_at TEXT);
    CREATE TABLE parts(id INTEGER PRIMARY KEY,part_number TEXT,description TEXT,quantity_on_hand REAL,updated_at TEXT);
    CREATE TABLE warehouses(id INTEGER PRIMARY KEY,code TEXT,name TEXT,active INTEGER);
    CREATE TABLE unmatched_part_requests(id INTEGER PRIMARY KEY,repair_id INTEGER,requested_text TEXT,requested_quantity REAL,
      warehouse_code TEXT,requested_by_user_id INTEGER,technician_id INTEGER,status TEXT DEFAULT 'open',handled_at TEXT,
      updated_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE part_warehouse_stock(id INTEGER PRIMARY KEY,part_id INTEGER,warehouse_id INTEGER,quantity_on_hand REAL,variant_key TEXT,updated_at TEXT);
    CREATE TABLE repair_parts(id INTEGER PRIMARY KEY,repair_id INTEGER,part_id INTEGER,quantity REAL,warehouse_stock_id INTEGER);
    CREATE TABLE repair_part_requests(id INTEGER PRIMARY KEY,repair_id INTEGER,part_id INTEGER,warehouse_id INTEGER,
      requested_quantity REAL,reserved_quantity REAL,used_quantity REAL,status TEXT,closed_at TEXT,updated_at TEXT);
    CREATE TABLE repair_planned_parts(id INTEGER PRIMARY KEY,repair_id INTEGER,part_id INTEGER,used_quantity REAL,removed_at TEXT,updated_at TEXT);
    CREATE TABLE repair_job_events(id INTEGER PRIMARY KEY,repair_id INTEGER,user_id INTEGER,technician_id INTEGER,action TEXT,detail TEXT);
    CREATE TABLE repair_labor_timers(user_id INTEGER,repair_id INTEGER);
    CREATE TABLE part_lifecycle_events(id INTEGER PRIMARY KEY,part_id INTEGER,repair_id INTEGER,warehouse_id INTEGER,user_id INTEGER,event_type TEXT,quantity REAL,detail TEXT,created_at TEXT);
    INSERT INTO app_users VALUES(1,'Parts Guy','parts'),(2,'Technician','tech');
    INSERT INTO equipment VALUES(1,'482','CLARE');
    INSERT INTO repairs VALUES(1,1,22,'In Progress','CLARE','P-1 x1',CURRENT_TIMESTAMP),(2,1,33,'Completed','CLARE','',CURRENT_TIMESTAMP);
    INSERT INTO warehouses VALUES(1,'CLARE','Clare',1);
    INSERT INTO parts VALUES(1,'P-1','Water pump',4,CURRENT_TIMESTAMP);
    INSERT INTO unmatched_part_requests(id,repair_id,requested_text,requested_quantity,warehouse_code) VALUES(1,1,'Water pump',1,'CLARE'),(2,2,'Completed request',1,'CLARE');
    INSERT INTO part_warehouse_stock VALUES(1,1,1,4,'',CURRENT_TIMESTAMP);
    INSERT INTO repair_parts VALUES(1,1,1,1,1);
    INSERT INTO repair_part_requests VALUES(1,1,1,1,1,0,1,'closed',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
    INSERT INTO repair_planned_parts VALUES(1,1,1,1,NULL,CURRENT_TIMESTAMP);
    CREATE VIEW derived_repair_part_reservations AS SELECT id AS request_id,
      min(requested_quantity-used_quantity,(SELECT SUM(quantity_on_hand) FROM part_warehouse_stock s WHERE s.part_id=q.part_id AND s.warehouse_id=q.warehouse_id)) AS reserved_quantity
      FROM repair_part_requests q WHERE status='open';
  `);
  sql.exec(read('migrations/0191_part_order_tracking.sql'));
  function prepare(query){return {values:[],query,bind(...values){this.values=values;return this},async first(){return sql.prepare(query).get(...this.values)??null},async all(){return {results:sql.prepare(query).all(...this.values)}},async run(){const r=sql.prepare(query).run(...this.values);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}}}
  const db={prepare,async batch(statements){sql.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());sql.exec('COMMIT');return result}catch(error){sql.exec('ROLLBACK');throw error}}};
  return {db,sql};
}

test('phone order needs only dealer; later part number preserves original order actor/time and stock',async()=>{
  const {db,sql}=fixture();
  await tracking.savePhoneOrder(db,{requestId:1,dealerName:'Truck Dealer'},1);
  const first=sql.prepare('SELECT * FROM unmatched_part_requests WHERE id=1').get();
  assert.equal(first.status,'open');assert.equal(first.dealer_part_number,'');assert.equal(first.ordered_by_user_id,1);assert.ok(first.ordered_at);
  await tracking.savePhoneOrder(db,{requestId:1,dealerName:'Truck Dealer',partNumber:'WP-482',reference:'Quote 700',expectedArrival:'2026-12-10'},2);
  const second=sql.prepare('SELECT * FROM unmatched_part_requests WHERE id=1').get();
  assert.equal(second.dealer_part_number,'WP-482');assert.equal(second.ordered_at,first.ordered_at);assert.equal(second.ordered_by_user_id,1);
  assert.equal(sql.prepare('SELECT quantity_on_hand FROM part_warehouse_stock').get().quantity_on_hand,4);
  assert.equal(sql.prepare('SELECT count(*) n FROM parts').get().n,1);
});

test('phone orders reject missing dealer, completed repair, and handled or matched requests',async()=>{
  const {db,sql}=fixture();
  await assert.rejects(()=>tracking.savePhoneOrder(db,{requestId:1},1),/dealer/);
  await assert.rejects(()=>tracking.savePhoneOrder(db,{requestId:2,dealerName:'Dealer'},1),/completed/);
  sql.exec("UPDATE unmatched_part_requests SET status='handled' WHERE id=1");
  await assert.rejects(()=>tracking.savePhoneOrder(db,{requestId:1,dealerName:'Dealer'},1),/closed/);
  sql.exec("UPDATE unmatched_part_requests SET status='open',matched_part_id=1 WHERE id=1");
  await assert.rejects(()=>tracking.savePhoneOrder(db,{requestId:1,dealerName:'Dealer'},1),/received/);
});

async function wrongPartRoute(db,user={id:2,role:'mechanic',technicianId:22,displayName:'Technician'}){
  globalThis.__partsTest={db,user,wait:waitModule.autoWaitAfterRequest,report:tracking.reportReservedWrongPart};
  return sourceModule('app/api/shop/remove-applied-part/route.ts',`
    const env={DB:globalThis.__partsTest.db};const user=globalThis.__partsTest.user;
    const getSessionUser=async()=>user;
    const isRepairTeamMember=async(db,id,tech)=>Number((await db.prepare('SELECT technician_id FROM repairs WHERE id=?').bind(id).first())?.technician_id)===tech;
    const normalizeWarehouseCode=value=>value;const allocateWaitingForPart=async()=>[];
    const autoWaitAfterRequest=globalThis.__partsTest.wait;const reportReservedWrongPart=globalThis.__partsTest.report;
    const shopPOST=async()=>Response.json({ok:true,waitingOnPart:true});
  `);
}
const request=(body)=>new Request('https://example.test/api/shop/remove-applied-part',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({repairId:'repair-1',partId:1,action:'wrongPart',operationKey:'test-return',...body})});

test('technician wrong part removes job charge, holds stock out of inventory, queues return and replacement',async()=>{
  const {db,sql}=fixture(),route=await wrongPartRoute(db);
  const response=await route.POST(request());assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM repair_parts').get().n,0);
  assert.equal(sql.prepare('SELECT quantity_on_hand FROM part_warehouse_stock').get().quantity_on_hand,4);
  const returns=await tracking.listPartReturns(db);assert.equal(returns.length,1);assert.equal(returns[0].quantity,1);assert.equal(returns[0].reportedBy,'Technician');
  assert.equal(sql.prepare('SELECT status FROM repairs WHERE id=1').get().status,'Waiting on Part');
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM unmatched_part_requests WHERE requested_text LIKE 'Replacement needed:%' AND status='open'").get().n,1);
  assert.equal(sql.prepare('SELECT used_quantity FROM repair_planned_parts').get().used_quantity,0);
  assert.equal(sql.prepare('SELECT status FROM repair_part_requests').get().status,'closed');
  assert.match(sql.prepare("SELECT detail FROM repair_job_events WHERE action='wrong_part_reported'").get().detail,/Held for dealer return/);
  const retry=await route.POST(request());assert.equal(retry.status,400);
  assert.equal((await tracking.listPartReturns(db)).length,1);
});

test('wrong part retains repair permissions and completed-work protection',async()=>{
  const {db,sql}=fixture();
  let route=await wrongPartRoute(db,{id:2,role:'mechanic',technicianId:99,displayName:'Other tech'});
  assert.equal((await route.POST(request())).status,400);
  sql.exec("UPDATE repairs SET status='Completed' WHERE id=1");route=await wrongPartRoute(db);
  assert.equal((await route.POST(request())).status,400);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM repair_parts').get().n,1);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM part_return_requests').get().n,0);
});

test('return and credit references remain trackable and cannot move backward',async()=>{
  const {db}=fixture(),route=await wrongPartRoute(db);await route.POST(request());
  await assert.rejects(()=>tracking.updatePartReturn(db,{returnId:1,status:'returned'}),/reference/);
  await tracking.updatePartReturn(db,{returnId:1,status:'returned',reference:'RMA-42'});
  assert.equal((await tracking.listPartReturns(db))[0].status,'returned');
  await tracking.updatePartReturn(db,{returnId:1,status:'credited',reference:'Credit-55'});
  assert.equal((await tracking.listPartReturns(db)).length,0);
  await assert.rejects(()=>tracking.updatePartReturn(db,{returnId:1,status:'returned',reference:'RMA-42'}),/already updated/);
});

test('wrong ready part is held outside available inventory without ever charging the job',async()=>{
  const {db,sql}=fixture();
  sql.exec("DELETE FROM repair_parts; UPDATE repair_part_requests SET requested_quantity=2,used_quantity=0,status='open' WHERE id=1");
  const result=await tracking.reportReservedWrongPart(db,{requestId:1,repairId:1,partId:1,userId:2,technicianId:22,operationKey:'ready-return',reason:'Does not fit'});
  assert.equal(result.quantity,2);
  assert.equal(sql.prepare('SELECT quantity_on_hand FROM part_warehouse_stock').get().quantity_on_hand,2);
  assert.equal((await tracking.listPartReturns(db))[0].quantity,2);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM repair_parts').get().n,0);
  assert.equal(sql.prepare("SELECT requested_quantity FROM unmatched_part_requests WHERE requested_text LIKE 'Replacement needed:%'").get().requested_quantity,2);
  await assert.rejects(()=>tracking.reportReservedWrongPart(db,{requestId:1,repairId:1,partId:1,userId:2,technicianId:22,operationKey:'ready-return',reason:'Does not fit'}),/No ready quantity/);
});

test('wrong-part waiting handoff saves the current timer and respects another active worker',async()=>{
  const {db,sql}=fixture();
  sql.exec('INSERT INTO repair_labor_timers VALUES(2,1)');let posted;
  const result=await waitModule.autoWaitAfterRequest(db,async request=>{posted=await request.json();return Response.json({ok:true,waitingOnPart:true})},
    {url:'https://example.test/api/shop/remove-applied-part',headers:new Headers()}, {id:2,technicianId:22},1,'Wrong part — replacement needed');
  assert.equal(result.waitingOnPart,true);assert.equal(posted.action,'repairOutcome');assert.equal(posted.outcome,'waiting_part');assert.equal(posted.repairId,'repair-1');
  sql.exec('DELETE FROM repair_labor_timers; INSERT INTO repair_labor_timers VALUES(77,1)');
  const other=await waitModule.autoWaitAfterRequest(db,async()=>{throw Error('Must not stop another worker')},
    {url:'https://example.test/api/shop',headers:new Headers()}, {id:2,technicianId:22},1,'Wrong part');
  assert.equal(other.activeLaborContinues,true);assert.equal(other.waitingOnPart,false);
});
