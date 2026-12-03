import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/tuneup-fixture.mjs';

function setup(t, count = 1) {
  const f = fixture(); t.after(() => f.close());
  for (let id = 1; id <= count; id++) { f.addTruck(id); f.history(id); }
  return f;
}

function seedLinked(f, row, key, status = 'New') {
  const source = `tuneup:${row.equipment_id}:${row.rule_id}:${key}`;
  const repair = f.sqlite.prepare("INSERT INTO repairs(equipment_id,title,status,source,maintenance_source_id) VALUES(?,'Renamed by manager',?,'tuneup',?)")
    .run(row.equipment_id, status, source);
  const id = Number(repair.lastInsertRowid);
  f.sqlite.prepare('INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,assignment_at,repair_id,created_by) VALUES(?,?,?,?,?,1)')
    .run(row.equipment_id, row.rule_id, key, row.assigned_at, id);
  return `repair-${id}`;
}

test('automation defaults off, offers a write-free preview, and creates no jobs even for approved due services', async t => {
  const f = setup(t); await f.approve(1);
  const before = f.sqlite.prepare('SELECT * FROM tuneup_automation_settings').get();
  assert.equal(before.enabled, 0);
  const preview = await f.preview();
  assert.equal(preview.enabled, false); assert.equal(preview.rows[0].approved, true);
  assert.equal(preview.rows[0].eligible, true, 'preview shows what enabling would create');
  assert.equal(f.count('repairs'), 0); assert.equal(f.count('tuneup_repair_cycles'), 0);
  const run = await f.run();
  assert.equal(run.enabled, false); assert.equal(run.processed, 0);
  assert.equal(f.count('repairs'), 0); assert.equal(f.count('tuneup_repair_cycles'), 0);
  assert.equal(f.sqlite.prepare('SELECT enabled FROM tuneup_automation_settings').get().enabled, 0);
});

test('only approved, due, verified active truck schedules enter the automatic queue', async t => {
  const f = setup(t, 13);
  f.sqlite.exec(`UPDATE equipment SET current_mileage=101000 WHERE id=2;
    UPDATE equipment SET current_mileage=109500 WHERE id=3;
    DELETE FROM tuneup_import_history WHERE equipment_id=4;
    UPDATE tuneup_import_history SET review_status='review' WHERE equipment_id=5;
    UPDATE tuneup_import_history SET review_status='not_applicable' WHERE equipment_id=6;
    UPDATE tuneup_import_history SET service_date=NULL WHERE equipment_id=7;
    INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,time_interval_days,warning_miles,warning_days,reason,updated_by)
      VALUES(7,1,'2026-01-01',10000,30,1000,0,'Both required',1);`);
  for (const id of [1,2,3,4,5,6,7,9,10,11,12,13]) await f.approve(id);
  f.sqlite.exec(`INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,reason,updated_by)
      VALUES(9,1,'2026-01-01',12000,'Changed after approval',1);
    UPDATE equipment SET active=0 WHERE id=10;
    UPDATE equipment SET archived_at='2026-12-01' WHERE id=11;
    UPDATE equipment SET equipment_type='trailer' WHERE id=12;
    UPDATE equipment SET merged_into_equipment_id=1 WHERE id=13;`);
  f.enable();
  const preview = await f.preview();
  assert.equal(preview.rows.filter(r => r.eligible).length, 1);
  assert.equal(preview.rows.find(r => r.eligible).equipment_id, 1);
  assert.equal(preview.rows.find(r => r.equipment_id === 3).status, 'Due soon');
  assert.equal(preview.rows.find(r => r.equipment_id === 7).missing, true);
  assert.equal(preview.rows.find(r => r.equipment_id === 9).approvalStale, true);
  assert.equal(preview.rows.filter(r => r.equipment_id >= 10).length, 0);
  const run = await f.run(); assert.equal(run.processed, 1);
  assert.equal(f.count('repairs'), 1);
  assert.equal(f.sqlite.prepare('SELECT equipment_id FROM repairs').get().equipment_id, 1);
});

test('manual creation and repeated scheduled runs reuse one linked repair, even after its title changes', async t => {
  const f = setup(t); const row = await f.approve(1); f.enable();
  const repairId = await f.createTuneupWorkOrder(f.db, row, 1);
  f.sqlite.exec("UPDATE repairs SET title='Adjusted shop description'");
  assert.equal(await f.createTuneupWorkOrder(f.db, row, 1), repairId);
  const preview = await f.preview();
  assert.equal(preview.rows[0].existingRepairId, repairId);
  assert.equal(preview.rows[0].eligible, false);
  assert.ok(preview.rows[0].blockReason);
  assert.equal((await f.run()).processed, 0);
  assert.equal((await f.run()).processed, 0);
  assert.equal(f.count('repairs'), 1); assert.equal(f.count('tuneup_repair_cycles'), 1);
});

test('two concurrent manual requests return the same linked work order', async t => {
  const f = setup(t); const [row] = await f.rows();
  const ids = await Promise.all([
    f.createTuneupWorkOrder(f.db, row, 1),
    f.createTuneupWorkOrder(f.db, row, 1),
  ]);
  assert.equal(ids[0], ids[1]); assert.equal(f.count('repairs'), 1);
  assert.equal(f.count('tuneup_repair_cycles'), 1);
});

test('legacy two-part and three-part cycles are recognized without creating a second job', async t => {
  const f = setup(t, 2);
  const first = await f.approve(1), second = await f.approve(2);
  const firstId = seedLinked(f, first, JSON.stringify([first.baselineDate, first.baselineMileage]));
  const secondId = seedLinked(f, second, JSON.stringify([second.assigned_at, second.baselineDate, second.baselineMileage]));
  f.enable();
  assert.equal(await f.createTuneupWorkOrder(f.db, first, 1), firstId);
  assert.equal(await f.createTuneupWorkOrder(f.db, second, 1), secondId);
  const preview = await f.preview();
  assert.equal(preview.rows.filter(r => r.eligible).length, 0);
  assert.equal(preview.rows.find(r => r.equipment_id === 1).existingRepairId, firstId);
  assert.equal((await f.run()).processed, 0);
  assert.equal(f.count('repairs'), 2); assert.equal(f.count('tuneup_repair_cycles'), 2);
});

test('an open manual repair with the same service title blocks automatic duplication without linking unrelated work', async t => {
  const f = setup(t); await f.approve(1); f.enable();
  f.sqlite.exec("INSERT INTO repairs(equipment_id,title,status,source) VALUES(1,'  VALVE ADJUSTMENT  ','Assigned','manual')");
  const preview = await f.preview();
  assert.equal(preview.rows[0].eligible, false); assert.ok(preview.rows[0].blockReason);
  assert.equal((await f.run()).processed, 0);
  assert.equal(f.count('repairs'), 1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM tuneup_repair_cycles WHERE repair_id IS NOT NULL').get().n, 0);
});

test('the twenty-job limit advances through the fleet instead of retrying the first twenty open jobs forever', async t => {
  const f = setup(t, 45);
  for (let id = 1; id <= 45; id++) await f.approve(id);
  f.enable();
  assert.equal((await f.run()).processed, 20);
  assert.equal(f.count('repairs'), 20);
  assert.equal((await f.preview()).rows.filter(r => r.eligible).length, 25);
  assert.equal((await f.run()).processed, 20);
  assert.equal((await f.run()).processed, 5);
  assert.equal((await f.run()).processed, 0);
  assert.equal(f.count('repairs'), 45);
  assert.equal(f.sqlite.prepare('SELECT COUNT(DISTINCT equipment_id) n FROM repairs').get().n, 45);
});

test('a failing schedule does not starve healthy due schedules later in the fleet', async t => {
  const f = setup(t, 23);
  for (let id = 1; id <= 23; id++) await f.approve(id);
  f.enable();
  f.sqlite.exec("CREATE TRIGGER simulated_broken_schedule BEFORE INSERT ON repairs WHEN NEW.equipment_id=1 BEGIN SELECT RAISE(ABORT,'Simulated invalid schedule'); END;");
  await f.run(); await f.run();
  assert.equal(f.count('repairs'), 22);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM repairs WHERE equipment_id=23').get().n, 1);
});

test('an entirely failing first batch moves behind untried schedules on the next run', async t => {
  const f = setup(t, 25);
  for (let id = 1; id <= 25; id++) await f.approve(id);
  f.enable();
  f.sqlite.exec("CREATE TRIGGER simulated_broken_batch BEFORE INSERT ON repairs WHEN NEW.equipment_id<=20 BEGIN SELECT RAISE(ABORT,'Persistent invalid schedule'); END;");
  const first = await f.run();
  assert.equal(first.processed, 0); assert.equal(first.errors.length, 20);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM tuneup_automation_events WHERE action='create_error'").get().n, 20);
  const second = await f.run(); assert.equal(second.processed, 5);
  assert.equal(f.count('repairs'), 5);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM repairs WHERE equipment_id>20').get().n, 5);
  assert.equal((await f.run()).processed, 0);
});

for (const [name, change] of [
  ['the master switch is disabled', "UPDATE tuneup_automation_settings SET enabled=0"],
  ['approval is revoked', 'DELETE FROM tuneup_automation_approvals'],
  ['the interval is edited', 'UPDATE tuneup_component_rules SET mileage_interval=50000 WHERE id=1'],
  ['the assigned component changes', "UPDATE equipment_tuneup_components SET assigned_at='new-assignment' WHERE equipment_id=1"],
  ['the odometer changes', 'UPDATE equipment SET current_mileage=100001 WHERE id=1'],
  ['imported service history requires review', "UPDATE tuneup_import_history SET review_status='review' WHERE equipment_id=1"],
  ['a truck interval override changes', "INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,reason,updated_by) VALUES(1,1,'2026-01-01',50000,'New verification',1)"],
]) {
  test(`automatic creation rechecks authorization and schedule atomically when ${name} before the batch`, async t => {
    const f = setup(t); await f.approve(1); f.enable();
    f.beforeBatch(() => f.sqlite.exec(change));
    await f.run();
    assert.equal(f.count('repairs'), 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM tuneup_repair_cycles WHERE repair_id IS NOT NULL').get().n, 0);
  });
}

test('failed work-order batches roll back both repair and cycle reservation', async t => {
  const f = setup(t); const [row] = await f.rows(); f.failBatch(1);
  await assert.rejects(f.createTuneupWorkOrder(f.db, row, 1), /Injected/);
  assert.equal(f.count('repairs'), 0); assert.equal(f.count('tuneup_repair_cycles'), 0);
});

test('a new completed service generation can be due again even when its date and mileage match the prior baseline', async t => {
  const f = setup(t); let row = await f.approve(1); f.enable();
  const first = await f.createTuneupWorkOrder(f.db, row, 1);
  const repairId = Number(first.replace('repair-', ''));
  f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(repairId);
  await f.prepareTuneupCompletion(f.db, repairId, 7, {tuneupServiceDate: row.baselineDate, tuneupServiceMileage: row.baselineMileage});
  f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(repairId);
  [row] = await f.rows();
  assert.equal(row.baselineRepairId, repairId); assert.equal(row.status, 'Due / overdue');
  const run = await f.run(); assert.equal(run.processed, 1);
  assert.equal(f.count('repairs'), 2); assert.equal(f.count('tuneup_repair_cycles'), 2);
  assert.equal((await f.run()).processed, 0);
});

test('multiple same-date and mileage completions advance beyond an initial legacy cycle', async t => {
  const f = setup(t); const row = await f.approve(1); f.enable();
  let current = seedLinked(f, row, JSON.stringify([row.baselineDate, row.baselineMileage]));
  const ids = new Set([current]);
  for (let generation = 0; generation < 2; generation++) {
    const id = Number(current.replace('repair-', ''));
    f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(id);
    await f.prepareTuneupCompletion(f.db, id, 7, {tuneupServiceDate: row.baselineDate, tuneupServiceMileage: row.baselineMileage});
    f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(id);
    assert.equal((await f.run()).processed, 1);
    current = 'repair-' + f.sqlite.prepare("SELECT id FROM repairs WHERE status='New'").get().id;
    assert.equal(ids.has(current), false); ids.add(current);
  }
  assert.equal(f.count('repairs'), 3); assert.equal(f.count('tuneup_service_completions'), 2);
  assert.equal((await f.run()).processed, 0);
});

test('a service completion arriving after preview prevents a work order from using the stale baseline', async t => {
  const f = setup(t); await f.approve(1); f.enable();
  f.beforeBatch(() => f.sqlite.exec(`INSERT INTO repairs(id,equipment_id,title,status,source) VALUES(99,1,'Finished service','Completed','tuneup');
    INSERT INTO tuneup_service_completions(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by)
    VALUES(99,1,1,'2026-01-01','2026-12-01',120000,7);`));
  assert.equal((await f.run()).processed, 0);
  assert.equal(f.count('repairs'), 1);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM repairs WHERE status='New'").get().n, 0);
});

test('a cancelled legacy cycle stays suppressed until a confirmed physical replacement starts a new assignment', async t => {
  const f = setup(t); const row = await f.approve(1); f.enable();
  seedLinked(f, row, JSON.stringify([row.baselineDate, row.baselineMileage]), 'Completed - Cancelled');
  assert.equal((await f.run()).processed, 0);
  f.sqlite.prepare(`INSERT INTO tuneup_component_replacements(equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,notes,recorded_by)
    VALUES(1,'engine',1,1,'2026-01-01','replacement-assignment',?,?,'Confirmed replacement',1)`)
    .run(row.baselineDate, row.baselineMileage);
  f.sqlite.exec('INSERT INTO tuneup_replacement_baselines(replacement_id,rule_id) VALUES(1,1)');
  assert.equal((await f.run()).processed, 0, 'replacement must be approved again');
  await f.approve(1);
  assert.equal((await f.run()).processed, 1);
  assert.equal((await f.run()).processed, 0);
  assert.equal(f.count('repairs'), 2);
});
