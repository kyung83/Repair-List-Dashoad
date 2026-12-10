import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import vm from 'node:vm';
import ts from 'typescript';

const source=readFileSync(new URL('../lib/shop-duties.ts',import.meta.url),'utf8');
const ui=readFileSync(new URL('../app/shop-duties/page.tsx',import.meta.url),'utf8');
const route=readFileSync(new URL('../app/api/shop-duties/setup/route.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{fileName:'lib/shop-duties.ts',compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
const exports={};
vm.runInNewContext(compiled.outputText,{exports,require(name){if(name==='./billing')return {getShopLaborRate:()=>0};throw new Error('Unexpected import: '+name);}});
const {archiveOverdueBathroomCleaning,getBathroomCleaningArchive,setBathroomCleaningProgramArchived}=exports;

function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`
  CREATE TABLE app_users(id INTEGER PRIMARY KEY,display_name TEXT);
  CREATE TABLE shop_duty_templates(id INTEGER PRIMARY KEY,template_key TEXT,active INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE shop_duty_assignments(
   id INTEGER PRIMARY KEY,template_id INTEGER,period_key TEXT,due_date TEXT,assigned_user_id INTEGER,
   status TEXT,started_at TEXT,completed_at TEXT,notes TEXT,supplies_needed TEXT,
   updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE shop_duty_template_items(id INTEGER PRIMARY KEY,section_name TEXT,item_text TEXT,sort_order INTEGER);
  CREATE TABLE shop_duty_item_results(assignment_id INTEGER,item_id INTEGER,result TEXT,comment TEXT);
  INSERT INTO app_users VALUES (1,'Shop Manager'),(2,'Clare Mechanic');
  INSERT INTO shop_duty_templates(id,template_key,active) VALUES (1,'bathroom-weekly',1),(2,'shift-shop-inspection',1);
  INSERT INTO shop_duty_assignments(id,template_id,period_key,due_date,assigned_user_id,status,notes,supplies_needed) VALUES
   (10,1,'week:2020-01-06','2020-01-10',2,'pending','Original note','Paper towels'),
   (11,1,'week:2020-01-13','2020-01-17',2,'in_progress','',''),
   (12,1,'week:2020-01-20','2020-01-24',2,'completed','Restroom cleaned',''),
   (13,1,'week:2099-01-05','2099-01-09',2,'pending','',''),
   (14,2,'shift:2020-01-06','2020-01-06',2,'pending','','');
  INSERT INTO shop_duty_template_items VALUES (1,'Restroom','Clean sink',1);
  INSERT INTO shop_duty_item_results VALUES(12,1,'done','No issues');
 `);
 const db={
  prepare(sql){
   const statement=sqlite.prepare(sql);let values=[];
   return {
    bind(...args){values=args;return this;},
    async first(){return statement.get(...values)??null;},
    async all(){return {results:statement.all(...values)};},
    async run(){const out=statement.run(...values);return {meta:{changes:out.changes,last_row_id:out.lastInsertRowid}};},
   };
  }
 };
 return {sqlite,db};
}

test('manager can archive only overdue never-started bathroom weeks without marking them completed',async()=>{
 const f=fixture();
 try{
  const out=await archiveOverdueBathroomCleaning(f.db,1,{assignmentId:10,reason:'Cleaning was missed'});
  assert.equal(out.status,'skipped');
  const row=f.sqlite.prepare('SELECT status,notes,supplies_needed FROM shop_duty_assignments WHERE id=10').get();
  assert.equal(row.status,'skipped');
  assert.match(row.notes,/Original note/);
  assert.match(row.notes,/Archived without completion/);
  assert.match(row.notes,/Shop Manager/);
  assert.match(row.notes,/Cleaning was missed/);
  assert.equal(row.supplies_needed,'Paper towels');
  const archive=await getBathroomCleaningArchive(f.db);
  assert.equal(archive.length,2);
  assert.equal(archive[0].id,12);
  assert.equal(archive[0].items[0].result,'done');
  assert.equal(archive[0].items[0].comment,'No issues');
  assert.equal(archive[1].id,10);
  assert.equal(archive[1].status,'skipped');
  assert.equal(archive.some(x=>x.id===11||x.id===13||x.id===14),false);
 }finally{f.sqlite.close();}
});

test('archiving rejects active, future, unrelated, and previously archived duty records',async()=>{
 const f=fixture();
 try{
  for(const id of [11,12,13,14]){
   await assert.rejects(archiveOverdueBathroomCleaning(f.db,1,{assignmentId:id,reason:'Not done'}));
  }
  await assert.rejects(archiveOverdueBathroomCleaning(f.db,1,{assignmentId:10,reason:'   '}),/reason/);
  await archiveOverdueBathroomCleaning(f.db,1,{assignmentId:10,reason:'Missed'});
  await assert.rejects(archiveOverdueBathroomCleaning(f.db,1,{assignmentId:10,reason:'Try again'}),/Only never-started/);
  assert.equal(f.sqlite.prepare('SELECT status FROM shop_duty_assignments WHERE id=11').get().status,'in_progress');
  assert.equal(f.sqlite.prepare('SELECT status FROM shop_duty_assignments WHERE id=13').get().status,'pending');
 }finally{f.sqlite.close();}
});

test('archiving the whole check stops the program while retaining past and pending assignments',async()=>{
 const f=fixture();
 try{
  await assert.rejects(
   setBathroomCleaningProgramArchived(f.db,1,{archived:true}),
   /in progress/
  );
  // A running check must finish first; archiving cannot strand an active technician.
  f.sqlite.prepare("UPDATE shop_duty_assignments SET status='completed' WHERE id=11").run();
  const archived=await setBathroomCleaningProgramArchived(f.db,1,{archived:true});
  assert.equal(archived.archived,true);
  assert.equal(f.sqlite.prepare("SELECT active FROM shop_duty_templates WHERE id=1").get().active,0);
  assert.equal(f.sqlite.prepare("SELECT active FROM shop_duty_templates WHERE id=2").get().active,1);
  assert.equal(f.sqlite.prepare("SELECT status FROM shop_duty_assignments WHERE id=10").get().status,'pending');
  assert.equal(f.sqlite.prepare("SELECT status FROM shop_duty_assignments WHERE id=13").get().status,'pending');
  const history=await getBathroomCleaningArchive(f.db);
  assert.deepEqual(Array.from(history,row=>row.id),[13,12,11,10]);
  assert.equal(history[1].items[0].result,'done');
  assert.equal((await setBathroomCleaningProgramArchived(f.db,1,{archived:true})).changed,false);
  const restored=await setBathroomCleaningProgramArchived(f.db,1,{archived:false});
  assert.equal(restored.changed,true);
  assert.equal(f.sqlite.prepare("SELECT active FROM shop_duty_templates WHERE id=1").get().active,1);
  assert.equal((await getBathroomCleaningArchive(f.db)).length,2);
 }finally{f.sqlite.close();}
});

test('archived checks cannot be re-assigned or shown as active duties',()=>{
 assert.match(source,/JOIN shop_duty_templates t ON t.id=a.template_id/);
 assert.match(source,/WHERE a.assigned_user_id=\? AND a.status IN \('pending','in_progress'\) AND t.active=1/);
 assert.match(source,/WHERE t.active=1 AND a.status IN \('pending','in_progress'\) AND a.due_date < \?/);
 assert.match(source,/This Shop Duty check has been archived by management and cannot be started/);
 assert.match(source,/This Shop Duty check is archived. Restore it before assigning new work/);
});

test('bathroom archive stays manager-only and does not alter the technician workflow',()=>{
 assert.match(route,/const user = await requireManager\(request\)/);
 assert.match(route,/action === 'setBathroomProgramArchived'/);
 assert.match(ui,/Archived Checks/);
 assert.match(ui,/ARCHIVE ENTIRE BATHROOM CHECK/);
 assert.match(ui,/RESTORE ENTIRE CHECK/);
 assert.doesNotMatch(ui,/ARCHIVE MISSED WEEK/);
 assert.match(ui,/data\.bathroomArchive/);
 assert.match(ui,/PENDING WHEN ARCHIVED/);
 assert.doesNotMatch(ui,/DELETE FROM shop_duty_assignments/);
});
