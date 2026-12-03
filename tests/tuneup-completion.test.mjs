import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {calculateTuneupDue} from '../lib/tuneup-due.mjs';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE equipment(id INTEGER PRIMARY KEY);
 CREATE TABLE repairs(id INTEGER PRIMARY KEY,equipment_id INTEGER,status TEXT,source TEXT,maintenance_source_id TEXT);
 INSERT INTO equipment VALUES(1),(2);`);
 for(const file of ['0179_component_tuneup_groups.sql','0181_tuneup_linked_repairs.sql','0182_tuneup_completion.sql'])db.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
 db.exec(`INSERT INTO tuneup_component_groups(id,kind,name) VALUES(1,'engine','X15'),(2,'transmission','Allison');
 INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(1,'engine',1,'2026-01-01'),(1,'transmission',2,'2026-01-01'),(2,'engine',1,'2026-01-01');
 INSERT INTO tuneup_component_rules(id,group_id,item_name,mileage_interval) VALUES(1,1,'Valve adjustment',10000),(2,2,'Transmission fluid',20000);
 INSERT INTO repairs VALUES(1,1,'Assigned','tuneup','a'),(2,1,'Assigned','manual',NULL),(3,1,'Assigned','tuneup','b');
 INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by) VALUES(1,1,'old',1,1),(1,2,'old',3,1);`);
 return db;
}
test('linked completion requires service evidence and preserves other repairs',()=>{const db=fixture();assert.throws(()=>db.exec("UPDATE repairs SET status='Completed' WHERE id=1"),/verified service/);db.exec("UPDATE repairs SET status='Completed' WHERE id=2");assert.equal(db.prepare('SELECT count(*) n FROM tuneup_service_completions').get().n,0);db.close();});
test('valid completion records exactly one service and resets its calculation',()=>{const db=fixture();db.exec("INSERT INTO tuneup_completion_intents VALUES(1,1,1,'2026-01-01','2026-02-01',120000,7); UPDATE repairs SET status='Completed' WHERE id=1; UPDATE repairs SET status='Completed' WHERE id=1;");const rows=db.prepare('SELECT * FROM tuneup_service_completions').all();assert.equal(rows.length,1);assert.equal(rows[0].rule_id,1);assert.equal(rows[0].equipment_id,1);assert.equal(rows[0].mileage,120000);assert.equal(db.prepare('SELECT count(*) n FROM tuneup_completion_intents').get().n,0);assert.equal(db.prepare('SELECT status FROM repairs WHERE id=3').get().status,'Assigned');assert.equal(calculateTuneupDue({mileage_interval:10000,time_interval_days:null,warning_miles:1000,warning_days:0},rows[0],120000,'2026-02-01').nextMileage,130000);db.close();});
test('component changed after evidence entry blocks completion',()=>{const db=fixture();db.exec("INSERT INTO tuneup_completion_intents VALUES(1,1,1,'2026-01-01','2026-02-01',120000,7); UPDATE equipment_tuneup_components SET assigned_at='2026-02-02' WHERE equipment_id=1 AND kind='engine'");assert.throws(()=>db.exec("UPDATE repairs SET status='Completed' WHERE id=1"),/verified service/);assert.equal(db.prepare('SELECT count(*) n FROM tuneup_service_completions').get().n,0);db.close();});
test('cancelled repair never resets service',()=>{const db=fixture();db.exec("INSERT INTO tuneup_completion_intents VALUES(1,1,1,'2026-01-01','2026-02-01',120000,7); UPDATE repairs SET status='Completed - Cancelled' WHERE id=1");assert.equal(db.prepare('SELECT count(*) n FROM tuneup_service_completions').get().n,0);db.close();});
