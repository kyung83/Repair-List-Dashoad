import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, productionModules} from './helpers/tuneup-fixture.mjs';

function setup(t) {
  const f = fixture(); t.after(() => f.close());
  for (const id of [1,2]) { f.addTruck(id); f.history(id); }
  f.sqlite.exec("INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(1,'transmission',2,'2026-01-01')");
  f.history(1, {item: 'Transmission fluid', mileage: 90000});
  return f;
}
async function job(f, equipmentId = 1, ruleId = 1) {
  const row = (await f.rows()).find(r => r.equipment_id === equipmentId && r.rule_id === ruleId);
  const id = Number((await f.createTuneupWorkOrder(f.db, row, 1)).replace('repair-', ''));
  f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(id);
  return {id, row};
}
const evidence = {tuneupServiceDate: '2026-12-01', tuneupServiceMileage: '120000'};
const close = (f, id) => f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(id);
function routes(f) {
  const load = productionModules({
    'cloudflare:workers': {env: {DB: f.db}},
    '@/lib/auth': {getSessionUser: async () => ({id: 1, role: 'admin'})},
  });
  const request = (path, body) => new Request(`https://test.invalid/api/${path}`, {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body),
  });
  return {
    override: body => load('app/api/tuneup-overrides/route.ts').POST(request('tuneup-overrides', body)),
    replace: body => load('app/api/tuneup-replacements/route.ts').POST(request('tuneup-replacements', body)),
  };
}
const replacement = {
  equipmentId: 1, groupId: 1, kind: 'engine', assignmentAt: '2026-01-01',
  date: '2026-12-01', mileage: '120000', notes: 'Installed replacement engine',
  serial: 'test-engine', ruleIds: [1], confirm: true,
};

test('linked completion requires evidence, records one service, and resets only its truck and rule', async t => {
  const f = setup(t);
  const engine = await job(f), transmission = await job(f, 1, 2);
  assert.throws(() => close(f, engine.id), /verified service/);
  assert.equal(f.count('tuneup_service_completions'), 0);
  await f.prepareTuneupCompletion(f.db, engine.id, 7, evidence);
  close(f, engine.id); close(f, engine.id);
  const completions = f.sqlite.prepare('SELECT * FROM tuneup_service_completions').all();
  assert.equal(completions.length, 1); assert.equal(completions[0].rule_id, 1);
  assert.equal(completions[0].equipment_id, 1); assert.equal(completions[0].mileage, 120000);
  assert.equal(completions[0].service_date, '2026-12-01'); assert.equal(completions[0].completed_by, 7);
  assert.equal(f.count('tuneup_completion_intents'), 0);
  const rows = await f.rows();
  const changed = rows.find(r => r.equipment_id === 1 && r.rule_id === 1);
  assert.equal(changed.nextMileage, 130000); assert.equal(changed.status, 'Current');
  assert.equal(changed.baselineRepairId, engine.id);
  const untouched = rows.filter(r => r.equipment_id !== 1 || r.rule_id !== 1);
  assert.ok(untouched.every(r => r.status === 'Due / overdue' && r.baselineRepairId === null));
  assert.equal(f.sqlite.prepare('SELECT status FROM repairs WHERE id=?').get(transmission.id).status, 'New');
});

test('ordinary work orders and cancellation do not record tune-up service or reset baselines', async t => {
  const f = setup(t); const {id} = await job(f);
  await f.prepareTuneupCompletion(f.db, id, 7, evidence);
  f.sqlite.prepare("UPDATE repairs SET status='Completed - Cancelled' WHERE id=?").run(id);
  f.sqlite.exec("INSERT INTO repairs(equipment_id,title,status,source) VALUES(1,'Ordinary repair','Assigned','manual')");
  const manualId = f.sqlite.prepare("SELECT id FROM repairs WHERE source='manual'").get().id;
  await f.prepareTuneupCompletion(f.db, manualId, 7, {}); close(f, manualId);
  assert.equal(f.count('tuneup_service_completions'), 0);
  const row = (await f.rows()).find(r => r.equipment_id === 1 && r.rule_id === 1);
  assert.equal(row.baselineMileage, 100000); assert.equal(row.baselineRepairId, null);
});

test('completion validates actual dates, whole mileage, prior baseline, and the active technician', async t => {
  const f = setup(t); const {id} = await job(f);
  for (const bad of [
    {tuneupServiceDate: ''}, {tuneupServiceDate: '2026-02-30'},
    {tuneupServiceDate: '2027-01-01'}, {tuneupServiceDate: '2026-10-31'},
    {tuneupServiceMileage: ''}, {tuneupServiceMileage: '-1'},
    {tuneupServiceMileage: '120000.5'}, {tuneupServiceMileage: '99999'},
    {tuneupServiceMileage: '9007199254740992'},
  ]) {
    await assert.rejects(f.prepareTuneupCompletion(f.db, id, 7, {...evidence, ...bad}), /service|mileage/i);
  }
  await assert.rejects(f.prepareTuneupCompletion(f.db, id, 99, evidence), /actively|assignment/i);
  assert.equal(f.count('tuneup_completion_intents'), 0);
  assert.equal(f.count('tuneup_service_completions'), 0);
});

test('open tune-up work blocks component changes and physical replacement, including a concurrent replacement', async t => {
  const f = setup(t); const {id} = await job(f); const api = routes(f);
  assert.doesNotThrow(() => f.sqlite.exec("UPDATE equipment_tuneup_components SET assigned_at=assigned_at WHERE equipment_id=1 AND kind='engine'"));
  assert.throws(() => f.sqlite.exec("UPDATE equipment_tuneup_components SET assigned_at='new-engine' WHERE equipment_id=1 AND kind='engine'"), /outstanding linked/);
  let response = await api.replace(replacement);
  assert.equal(response.status, 400); assert.match((await response.json()).error, /outstanding linked/);
  assert.equal(f.count('tuneup_component_replacements'), 0);
  f.sqlite.prepare("UPDATE repairs SET status='Completed - Cancelled' WHERE id=?").run(id);
  f.beforeBatch(() => f.sqlite.prepare("UPDATE repairs SET status='Assigned' WHERE id=?").run(id));
  response = await api.replace(replacement);
  assert.equal(response.status, 400); assert.match((await response.json()).error, /outstanding linked/);
  assert.equal(f.count('tuneup_component_replacements'), 0);
  assert.equal(f.sqlite.prepare("SELECT assigned_at FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='engine'").get().assigned_at, '2026-01-01');
});

test('cancelled old work cannot later complete against a replacement component, even with a forged fresh intent', async t => {
  const f = setup(t); const {id} = await job(f); const api = routes(f);
  f.sqlite.prepare("UPDATE repairs SET status='Completed - Cancelled' WHERE id=?").run(id);
  const response = await api.replace(replacement); assert.equal(response.status, 200);
  const assigned = f.sqlite.prepare("SELECT assigned_at FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='engine'").get().assigned_at;
  f.sqlite.prepare("UPDATE repairs SET status='Assigned' WHERE id=?").run(id);
  await assert.rejects(f.prepareTuneupCompletion(f.db, id, 7, evidence), /assignment changed/i);
  f.sqlite.prepare('INSERT INTO tuneup_completion_intents(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by) VALUES(?,1,1,?,?,120000,7)')
    .run(id, assigned, evidence.tuneupServiceDate);
  assert.throws(() => close(f, id), /original component assignment/);
  assert.equal(f.count('tuneup_service_completions'), 0);
});

test('reopened completed work requires fresh evidence and cannot use its old history to bypass assignment validation', async t => {
  const f = setup(t); const {id} = await job(f);
  await f.prepareTuneupCompletion(f.db, id, 7, evidence); close(f, id);
  f.sqlite.prepare("UPDATE repairs SET status='Assigned' WHERE id=?").run(id);
  assert.throws(() => close(f, id), /verified service/);
  await f.prepareTuneupCompletion(f.db, id, 7, evidence); close(f, id);
  assert.equal(f.count('tuneup_service_completions'), 1);
  const response = await routes(f).replace(replacement); assert.equal(response.status, 200);
  f.sqlite.prepare("UPDATE repairs SET status='Assigned' WHERE id=?").run(id);
  await assert.rejects(f.prepareTuneupCompletion(f.db, id, 7, evidence), /assignment changed/i);
  assert.throws(() => close(f, id), /original component assignment/);
  assert.equal(f.count('tuneup_service_completions'), 1);
});

test('truck-specific overrides change only that schedule, invalidate its approval, and can be reset', async t => {
  const f = setup(t); const api = routes(f); await f.approve(1);
  const save = {
    action: 'save', equipmentId: 1, ruleId: 1, assignmentAt: '2026-01-01',
    miles: '30000', days: '', warningMiles: '1000', warningDays: '0', reason: 'Verified truck-specific schedule',
  };
  assert.equal((await api.override(save)).status, 200);
  let rows = await f.rows();
  assert.equal(rows.find(r => r.equipment_id === 1 && r.rule_id === 1).nextMileage, 130000);
  assert.equal(rows.find(r => r.equipment_id === 2 && r.rule_id === 1).nextMileage, 110000);
  assert.equal((await f.preview()).rows.find(r => r.equipment_id === 1 && r.rule_id === 1).approvalStale, true);
  assert.equal((await api.override({...save, action: 'reset', reason: 'Return to verified group schedule'})).status, 200);
  rows = await f.rows();
  assert.equal(rows.find(r => r.equipment_id === 1 && r.rule_id === 1).nextMileage, 110000);
  assert.equal(f.count('tuneup_unit_overrides'), 0); assert.equal(f.count('tuneup_override_events'), 2);
});

test('replacement resets only explicitly confirmed service baselines and retires old assignment overrides', async t => {
  const f = setup(t); const api = routes(f);
  f.sqlite.exec("INSERT INTO tuneup_component_rules(id,group_id,item_name,mileage_interval) VALUES(3,1,'DPF service',20000)");
  f.history(1, {item: 'DPF service', mileage: 80000});
  await f.approve(1);
  assert.equal((await api.override({action: 'save', equipmentId: 1, ruleId: 1, assignmentAt: '2026-01-01', miles: '30000', days: '', warningMiles: '0', warningDays: '0', reason: 'Old component schedule'})).status, 200);
  const response = await api.replace(replacement); assert.equal(response.status, 200);
  const rows = await f.rows();
  const engine = rows.find(r => r.equipment_id === 1 && r.rule_id === 1);
  assert.equal(engine.baselineMileage, 120000); assert.equal(engine.baselineDate, '2026-12-01');
  assert.equal(engine.nextMileage, 130000); assert.equal(engine.mileage_interval, 10000);
  assert.equal(engine.override_reason, null); assert.ok(engine.replacementBaselineId);
  const unconfirmed = rows.find(r => r.equipment_id === 1 && r.rule_id === 3);
  assert.equal(unconfirmed.status, 'Needs baseline'); assert.equal(unconfirmed.baselineMileage, null);
  const transmission = rows.find(r => r.equipment_id === 1 && r.rule_id === 2);
  assert.equal(transmission.baselineMileage, 90000); assert.equal(transmission.assigned_at, '2026-01-01');
  assert.equal(rows.find(r => r.equipment_id === 2 && r.rule_id === 1).baselineMileage, 100000);
  assert.equal((await f.preview()).rows.find(r => r.equipment_id === 1 && r.rule_id === 1).approvalStale, true);
  assert.equal(f.count('tuneup_component_replacements'), 1); assert.equal(f.count('tuneup_replacement_baselines'), 1);
  assert.equal(f.count('tuneup_component_assignment_history'), 1);
  assert.equal((await api.replace(replacement)).status, 400, 'repeated stale replacement cannot install twice');
  assert.equal(f.count('tuneup_component_replacements'), 1);
});

test('replacement rejects unrelated service selections and leaves both assignment and history intact', async t => {
  const f = setup(t); const response = await routes(f).replace({...replacement, ruleIds: [2]});
  assert.equal(response.status, 400);
  assert.equal(f.count('tuneup_component_replacements'), 0); assert.equal(f.count('tuneup_component_assignment_history'), 0);
  assert.equal(f.sqlite.prepare("SELECT assigned_at FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='engine'").get().assigned_at, '2026-01-01');
});

test('assignment migration backfills proven legacy ownership and leaves ambiguous cycles for review', t => {
  const f = fixture({through: 185}); t.after(() => f.close());
  for (let id = 1; id <= 7; id++) f.addTruck(id);
  f.sqlite.exec(`INSERT INTO tuneup_component_groups(id,kind,name) VALUES(3,'engine','Different engine');
    UPDATE equipment_tuneup_components SET assigned_at='2026-08-01' WHERE equipment_id=2;
    INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at)
      VALUES(3,'engine',1,3,1,'2026-03-01');`);
  const keys = [
    JSON.stringify(['2026-01-01',100000]), JSON.stringify(['2026-01-01',100000]),
    JSON.stringify(['2026-01-01',100000]), JSON.stringify(['original-assignment','2026-01-01',100000]),
    JSON.stringify(['2026-01-01',100000]), 'malformed historical key', JSON.stringify(['2026-01-01',100000]),
  ];
  for (let id = 1; id <= 7; id++) {
    f.sqlite.prepare("INSERT INTO repairs(id,equipment_id,title,status,source) VALUES(?,?,'Legacy tuneup','Completed - Cancelled','tuneup')").run(id,id);
    f.sqlite.prepare("INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,created_at) VALUES(?,1,?,?,1,'2026-02-01')").run(id,keys[id-1],id);
  }
  f.sqlite.exec(`INSERT INTO tuneup_service_completions(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by)
      VALUES(5,5,1,'historical-component','2026-02-01',100000,7);
    INSERT INTO tuneup_component_replacements(equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,notes,recorded_by,recorded_at)
      VALUES(7,'engine',1,1,'2026-01-01','2026-01-01T00:00:00.000Z#replacement','2026-01-01',100000,'Historical correction',1,'2026-03-01');`);
  f.migrate('0186_tuneup_assignment_integrity.sql');
  const cycles = f.sqlite.prepare('SELECT equipment_id,assignment_at FROM tuneup_repair_cycles ORDER BY equipment_id').all();
  assert.equal(cycles[0].assignment_at, '2026-01-01');
  assert.equal(cycles[1].assignment_at, null);
  assert.equal(cycles[2].assignment_at, null);
  assert.equal(cycles[3].assignment_at, 'original-assignment');
  assert.equal(cycles[4].assignment_at, 'historical-component');
  assert.equal(cycles[5].assignment_at, null);
  assert.equal(cycles[6].assignment_at, null);
  assert.equal(f.count('repairs'), 7); assert.equal(f.count('tuneup_service_completions'), 1);
  assert.throws(() => f.sqlite.exec("INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,created_by) VALUES(1,1,'missing-assignment',1)"), /assignment changed/);
});
