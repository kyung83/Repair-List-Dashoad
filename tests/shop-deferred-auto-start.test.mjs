import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const source = readFileSync(new URL('../app/api/shop/route-legacy.ts',import.meta.url),'utf8');
const queries = source.slice(source.indexOf('async function startLaborSession'),source.indexOf('async function startNextIfAvailable'))
  .split('env.DB.prepare(`').slice(1).map(part=>part.split('`')[0]);

test('automatic labor skips deferred work and cannot claim it even after selection',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE equipment(id,unit);
    CREATE TABLE repairs(id,equipment_id,technician_id,status,title,priority,driver,updated_at);
    CREATE TABLE repair_labor_timers(user_id,repair_id,technician_id,notes);
    CREATE TABLE repair_team_members(repair_id,technician_id);
    INSERT INTO repairs(id,equipment_id,technician_id,status) VALUES
      (734,1,15,'Completed'),(735,1,NULL,'Deferred to Next PM'),
      (736,2,15,'Assigned'),(737,1,15,' Deferred to Next Annual '),
      (738,1,22,'Open'),(739,1,NULL,'Waiting on Part');
  `);
  const [claim,start,next]=queries.map(sql=>db.prepare(sql));
  assert.equal(next.get(1,734,15,15),undefined);
  assert.equal(next.get(1,734,22,22).id,738);
  assert.equal(claim.run(15,'Tech',735,15,15).changes,0);
  assert.equal(start.run(47,15,'',737,15,15).changes,0);
  db.exec("UPDATE repairs SET status='Open' WHERE id=735");
  assert.equal(next.get(1,734,15,15).id,735);
  assert.equal(claim.run(15,'Tech',735,15,15).changes,1);
  assert.equal(start.run(47,15,'',735,15,15).changes,1);
  db.close();
});
