import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,productionModules} from './helpers/tuneup-fixture.mjs';

const offer=productionModules()('lib/tuneup-shop-visit.ts').offerTuneupsAtShopVisit;
function setup(t) {
 const f=fixture();t.after(()=>f.close());f.addTruck(1);f.history(1);return f;
}
function visit(f,source='manual',technicianId=null,equipmentId=1) {
 const v=f.sqlite.prepare('INSERT INTO repairs(equipment_id,title,status,source,technician_id) VALUES(?,?,?,?,?)')
  .run(equipmentId,'Truck in shop','New',source,technicianId);
 return Number(v.lastInsertRowid);
}
function getChild(f) {
 return f.sqlite.prepare("SELECT id,technician_id,status FROM repairs WHERE source='tuneup' ORDER BY id").all();
}
test('due tune-up joins a manual shop visit without activating the fleet-wide switch',async t=>{
 const f=setup(t);const parent=visit(f,'manual',7);
 const result=await offer(f.db,parent,7);
 assert.equal(result.eligible,1);assert.equal(result.created,1);assert.equal(result.linked,1);
 assert.equal(f.count('tuneup_repair_cycles'),1);
 const child=getChild(f)[0];assert.equal(child.status,'Assigned');assert.equal(child.technician_id,7);
 assert.equal(f.sqlite.prepare('SELECT visit_repair_id FROM tuneup_shop_visit_links WHERE repair_id=?').get(child.id).visit_repair_id,parent);
 assert.equal(f.sqlite.prepare('SELECT enabled FROM tuneup_automation_settings').get().enabled,0);
});
test('repeating the same visit does not create another repair or log duplicate attachments',async t=>{
 const f=setup(t);const parent=visit(f);
 await offer(f.db,parent,1);const again=await offer(f.db,parent,1);
 assert.equal(f.count('repairs'),2);assert.equal(f.count('tuneup_repair_cycles'),1);
 assert.equal(again.created,0);assert.equal(again.linked,0);
 assert.equal(f.count('tuneup_shop_visit_events'),1);
});
test('unverified, not-applicable, and non-due services are not attached',async t=>{
 const f=setup(t);f.sqlite.exec("UPDATE tuneup_import_history SET review_status='review' WHERE equipment_id=1");
 const parent=visit(f);let result=await offer(f.db,parent,1);
 assert.equal(result.eligible,0);assert.equal(getChild(f).length,0);
 f.sqlite.exec("UPDATE tuneup_import_history SET review_status='matched' WHERE equipment_id=1; UPDATE equipment SET current_mileage=100100 WHERE id=1");
 result=await offer(f.db,parent,1);assert.equal(result.eligible,0);
 f.sqlite.exec("UPDATE tuneup_import_history SET review_status='not_applicable' WHERE equipment_id=1; UPDATE equipment SET current_mileage=120000 WHERE id=1");
 result=await offer(f.db,parent,1);assert.equal(result.eligible,0);
});
test('roadside/other records are not treated as actual shop visits',async t=>{
 const f=setup(t);for(const source of ['roadside-breakdown','maintenance-action','tuneup']){
  const id=visit(f,source);const result=await offer(f.db,id,1);assert.equal(result.eligible,0);
 }
 assert.equal(f.count('tuneup_repair_cycles'),0);
 assert.equal(f.count('tuneup_shop_visit_links'),0);
});
test('unfinished tune-up requeues when manual repair closes, then reattaches to next PM with same repair ID',async t=>{
 const f=setup(t);const first=visit(f,'manual',7);await offer(f.db,first,7);
 const child=getChild(f)[0];
 f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(first);
 assert.equal(f.sqlite.prepare('SELECT status FROM repairs WHERE id=?').get(child.id).status,'Deferred to Next PM');
 assert.equal(f.sqlite.prepare('SELECT visit_repair_id FROM tuneup_shop_visit_links WHERE repair_id=?').get(child.id).visit_repair_id,null);
 const second=visit(f,'scheduled-pm',8);const r=await offer(f.db,second,1);
 assert.equal(r.created,0);assert.equal(r.linked,1);
 assert.equal(getChild(f).length,1);assert.equal(getChild(f)[0].id,child.id);
 assert.equal(getChild(f)[0].status,'Assigned');
 assert.equal(f.sqlite.prepare('SELECT visit_repair_id FROM tuneup_shop_visit_links WHERE repair_id=?').get(child.id).visit_repair_id,second);
 assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM tuneup_shop_visit_events WHERE action='deferred'").get().n,1);
});
test('uncompleted tune-up is also safely requeued when PM or annual closes',async t=>{
 for(const kind of ['scheduled-pm','scheduled-annual']){
  const f=fixture();try{f.addTruck(1);f.history(1);const parent=visit(f,kind);await offer(f.db,parent,1);
  f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(parent);
  assert.equal(getChild(f)[0].status,'Deferred to Next PM');
  assert.equal(f.sqlite.prepare('SELECT visit_repair_id FROM tuneup_shop_visit_links').get().visit_repair_id,null);
  }finally{f.close();}
 }
});
test('active tune-up labor blocks closing parent visit',async t=>{
 const f=setup(t);const parent=visit(f);await offer(f.db,parent,1);
 const child=getChild(f)[0];
 f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(child.id);
 assert.throws(()=>f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(parent),/Stop labor/);
 assert.equal(f.sqlite.prepare('SELECT status FROM repairs WHERE id=?').get(child.id).status,'New');
});
test('completed tune-up is not deferred and does not have its service baseline reset by parent close',async t=>{
 const f=setup(t);const parent=visit(f);await offer(f.db,parent,1);
 const child=getChild(f)[0];
 f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(child.id);
 await f.prepareTuneupCompletion(f.db,child.id,7,{tuneupServiceDate:'2026-12-01',tuneupServiceMileage:'120000'});
 f.sqlite.prepare('DELETE FROM repair_labor_timers WHERE repair_id=?').run(child.id);
 f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(child.id);
 f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(parent);
 assert.equal(getChild(f)[0].status,'Completed');
 assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM tuneup_shop_visit_events WHERE action='deferred'").get().n,0);
});
test('technician changes on a real visit follow an unstarted attached tune-up',async t=>{
 const f=setup(t);const parent=visit(f);await offer(f.db,parent,1);
 f.sqlite.prepare("UPDATE repairs SET technician_id=7,status='Assigned' WHERE id=?").run(parent);
 assert.equal(getChild(f)[0].technician_id,7);
 assert.equal(getChild(f)[0].status,'Assigned');
});
test('Repair Board dispatch runs capture only for actual shop actions, not a GET',()=>{
 const source=readFileSync(new URL('../app/api/repair-board/route.ts',import.meta.url),'utf8');
 assert.match(source,/\['createRepair','createMaintenanceRepair','createDvirRepair'\]/);
 assert.match(source,/attachVisitTuneups\(request\.clone\(\),result\.repairId\)/);
 assert.doesNotMatch(source.slice(source.indexOf('export async function GET'),source.indexOf('async function attachVisitTuneups')),/offerTuneupsAtShopVisit/);
});
