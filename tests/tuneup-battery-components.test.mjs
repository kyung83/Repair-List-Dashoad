import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, productionModules} from './helpers/tuneup-fixture.mjs';

const migration = '0187_tuneup_battery_components.sql';
const batteries = {
  starting_batteries: {groupId: 17, ruleId: 16, item: 'Batteries', days: 365},
  agm_batteries: {groupId: 18, ruleId: 17, item: 'AGM Batteries', days: 180},
};

function legacy(t) {
  const f = fixture({through: 186}); t.after(() => f.close());
  f.addTruck(1, 120000, {unit: '516(SC)'});
  f.addTruck(2, 120000, {unit: '452(DC)'});
  f.addTruck(3, 120000, {unit: '519(SC)'});
  f.sqlite.exec(`
    INSERT INTO tuneup_component_groups(id,kind,name) VALUES
      (17,'general','Starting Batteries'),(18,'general','AGM Batteries'),(19,'general','Fifth-wheel cleaning');
    INSERT INTO tuneup_component_rules(id,group_id,item_name,time_interval_days) VALUES
      (16,17,'Batteries',365),(17,18,'AGM Batteries',180),(18,19,'Fifth-wheel cleaning',120);
  `);
  return f;
}

function migrate(f) {
  f.migrate(migration);
  assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
}

function api(f) {
  f.advanceToLatest();
  const load = productionModules({
    'cloudflare:workers': {env: {DB: f.db}},
    '@/lib/auth': {getSessionUser: async () => ({id: 1, role: 'admin', displayName: 'Test manager'})},
  });
  const request = (path, body) => new Request(`https://test.invalid/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'content-type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  const groups = load('app/api/tuneup-groups/route.ts');
  const replacement = load('app/api/tuneup-replacements/route.ts');
  const override = load('app/api/tuneup-overrides/route.ts');
  return {
    groups: () => groups.GET(request('tuneup-groups')),
    assign: (equipmentId, groupId) => groups.POST(request('tuneup-groups', {action: 'assign', equipmentId, groupId})),
    createGroup: (kind, name) => groups.POST(request('tuneup-groups', {action: 'group', kind, name})),
    replace: (kind, assignmentAt) => replacement.POST(request('tuneup-replacements', {
      equipmentId: 1, kind, groupId: batteries[kind].groupId, assignmentAt,
      date: '2026-12-01', mileage: '120000', serial: `test-${kind}`,
      notes: 'Confirmed battery replacement', ruleIds: [batteries[kind].ruleId], confirm: true,
    })),
    override: (kind, assignmentAt) => override.POST(request('tuneup-overrides', {
      action: 'save', equipmentId: 1, ruleId: batteries[kind].ruleId, assignmentAt,
      miles: '', days: '400', warningMiles: '0', warningDays: '0', reason: 'Verified unit battery schedule',
    })),
  };
}

async function dual(t) {
  const f = legacy(t); migrate(f); const routes = api(f);
  assert.equal((await routes.assign(1, 17)).status, 200);
  assert.equal((await routes.assign(1, 18)).status, 200);
  return {f, routes};
}

const snapshot = (f, table) => JSON.stringify(f.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
const batteryRows = async f => (await f.rows()).filter(row => row.equipment_id === 1 && [16,17].includes(row.rule_id));

test('battery migration preserves existing identities, service evidence, cycles, overrides, and physical replacement history', async t => {
  const f = legacy(t);
  f.addTruck(4, 120000, {unit: '550(SC)'});
  f.sqlite.exec(`
    INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES
      (1,'general',17,'starting-before-install'),(2,'general',17,'dc-original-assignment'),(3,'general',18,'agm-original-assignment'),
      (4,'general',19,'unrelated-general-assignment');
    INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at)
      VALUES(2,'general',NULL,17,1,'2026-01-01'),(3,'general',NULL,18,1,'2026-01-02'),(4,'general',NULL,19,1,'2026-01-03');
    INSERT INTO tuneup_component_replacements(id,equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,serial_number,notes,recorded_by,recorded_at)
      VALUES(10,1,'general',17,17,'starting-before-install','2026-01-01T00:00:00.000Z#starting','2025-01-01',90000,'start-original','Existing physical installation',1,'2026-01-01');
    INSERT INTO tuneup_replacement_baselines(replacement_id,rule_id) VALUES(10,16);
    INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,time_interval_days,reason,updated_by)
      VALUES(1,16,'2026-01-01T00:00:00.000Z#starting',400,'Existing battery override',1);
    INSERT INTO tuneup_override_events(equipment_id,rule_id,assignment_at,action,details,user_id)
      VALUES(1,16,'2026-01-01T00:00:00.000Z#starting','save','Existing battery override',1);
  `);
  f.history(2, {item: 'Batteries', date: '2025-01-01', mileage: 90000});
  f.history(3, {item: 'AGM Batteries', date: '2026-01-01', mileage: 90000});
  // Seed linked work using the schema and completion trigger available before
  // this migration; the current helpers require later catalog/baseline tables.
  const completedId = 1, openId = 2;
  f.sqlite.exec(`INSERT INTO repairs(id,equipment_id,title,status,source) VALUES
      (1,1,'Batteries','Assigned','tuneup'),(2,2,'Batteries','Assigned','tuneup');
    INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at) VALUES
      (1,16,'["2026-01-01T00:00:00.000Z#starting","2025-01-01",90000,null,10]',1,1,'2026-01-01T00:00:00.000Z#starting'),
      (2,16,'["dc-original-assignment","2025-01-01",90000,null,null]',2,1,'dc-original-assignment');
    INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(1,7),(2,7);
    INSERT INTO tuneup_completion_intents(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by) VALUES
      (1,1,16,'2026-01-01T00:00:00.000Z#starting','2026-06-01',110000,7),
      (2,2,16,'dc-original-assignment','2026-11-01',120000,7);
    UPDATE repairs SET status='Completed' WHERE id=1;
    INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by) VALUES(2,16,'existing approval',1);`);
  const tables = ['tuneup_component_rules','tuneup_import_history','tuneup_repair_cycles',
    'tuneup_service_completions','tuneup_completion_intents','tuneup_unit_overrides','tuneup_override_events',
    'tuneup_replacement_baselines','tuneup_automation_settings','tuneup_automation_approvals','tuneup_automation_events','repairs'];
  const before = new Map(tables.map(table => [table, snapshot(f, table)]));
  const assignmentsBefore = f.sqlite.prepare('SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components ORDER BY equipment_id,group_id').all();
  const historyBefore = f.sqlite.prepare('SELECT * FROM tuneup_component_assignment_history ORDER BY id').all();
  const replacementBefore = f.sqlite.prepare('SELECT * FROM tuneup_component_replacements WHERE id=10').get();
  const groupsBefore = f.sqlite.prepare('SELECT id,name,active FROM tuneup_component_groups ORDER BY id').all();
  migrate(f);
  assert.deepEqual(f.sqlite.prepare('SELECT id,name,active FROM tuneup_component_groups ORDER BY id').all(), groupsBefore);
  assert.deepEqual(f.sqlite.prepare('SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components ORDER BY equipment_id,group_id').all(), assignmentsBefore);
  for (const [table, data] of before) assert.equal(snapshot(f, table), data, `${table} is preserved`);
  assert.equal(f.sqlite.prepare('SELECT kind FROM tuneup_component_groups WHERE id=17').get().kind, 'starting_batteries');
  assert.equal(f.sqlite.prepare('SELECT kind FROM tuneup_component_groups WHERE id=18').get().kind, 'agm_batteries');
  assert.equal(f.sqlite.prepare('SELECT kind FROM tuneup_component_groups WHERE id=19').get().kind, 'general');
  assert.equal(f.sqlite.prepare('SELECT kind FROM equipment_tuneup_components WHERE equipment_id=2 AND group_id=17').get().kind, 'starting_batteries');
  const historyAfter = f.sqlite.prepare('SELECT * FROM tuneup_component_assignment_history ORDER BY id').all();
  assert.deepEqual(historyAfter.map(({kind, ...row}) => row), historyBefore.map(({kind, ...row}) => row));
  assert.ok(historyAfter.every(row => row.kind === (row.new_group_id === 18 ? 'agm_batteries' : row.new_group_id === 17 ? 'starting_batteries' : 'general')));
  const replacementAfter = f.sqlite.prepare('SELECT * FROM tuneup_component_replacements WHERE id=10').get();
  assert.equal(replacementAfter.kind, 'starting_batteries');
  assert.deepEqual({...replacementAfter, kind: replacementBefore.kind}, {...replacementBefore});
  f.advanceToLatest();
  const migrated = (await f.rows()).find(row => row.equipment_id === 1 && row.rule_id === 16);
  assert.equal(migrated.baselineRepairId, completedId); assert.equal(migrated.time_interval_days, 400);
  assert.equal(migrated.assigned_at, '2026-01-01T00:00:00.000Z#starting');
  assert.equal(f.sqlite.prepare('SELECT signature FROM tuneup_automation_approvals WHERE equipment_id=2 AND rule_id=16').get().signature,'existing approval');
  assert.equal((await f.preview()).enabled, false);
  f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(openId);
  assert.equal(f.sqlite.prepare('SELECT assignment_at FROM tuneup_service_completions WHERE repair_id=?').get(openId).assignment_at, 'dc-original-assignment');
});

test('a historical switch between battery types remains a baseline-review marker for both components', async t => {
  const f = legacy(t);
  f.sqlite.exec(`
    INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(1,'general',18,'legacy-switch');
    INSERT INTO tuneup_component_assignment_history(id,equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at)
      VALUES(20,1,'general',17,18,1,'2026-01-01');
  `);
  f.history(1, {item: 'Batteries', date: '2025-12-15', mileage: 90000});
  f.history(1, {item: 'AGM Batteries', date: '2025-12-15', mileage: 90000});
  migrate(f);
  const original = f.sqlite.prepare('SELECT * FROM tuneup_component_assignment_history WHERE id=20').get();
  assert.equal(original.kind, 'agm_batteries'); assert.equal(original.changed_at, '2026-01-01');
  assert.equal(original.old_group_id, 17); assert.equal(original.new_group_id, 18); assert.equal(original.changed_by, 1);
  const markers = f.sqlite.prepare('SELECT kind FROM tuneup_component_assignment_history WHERE old_group_id=17 AND new_group_id=18 ORDER BY kind').all();
  assert.deepEqual(markers.map(row => row.kind), ['agm_batteries','starting_batteries']);
  assert.equal((await api(f).assign(1, 17)).status, 200);
  const rows = await batteryRows(f); assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.status === 'Needs baseline' && row.baselineDate === null && row.reason));
});

test('an SC truck can keep both battery assignments alongside General while a DC truck keeps Starting only', async t => {
  const {f,routes} = await dual(t);
  assert.equal((await routes.assign(1, 19)).status, 200);
  assert.equal((await routes.assign(2, 17)).status, 200);
  let response = await routes.groups(); assert.equal(response.status, 200);
  let data = await response.json();
  const sc = data.assignments.filter(row => row.equipment_id === 1);
  assert.deepEqual(sc.map(row => row.kind).sort(), ['agm_batteries','engine','general','starting_batteries']);
  assert.equal(data.assignments.some(row => row.equipment_id === 2 && row.kind === 'starting_batteries'), true);
  assert.equal(data.assignments.some(row => row.equipment_id === 2 && row.kind === 'agm_batteries'), false);
  const before = snapshot(f, 'equipment_tuneup_components'), historyBefore = snapshot(f, 'tuneup_component_assignment_history');
  for (const groupId of [17,18,19]) assert.equal((await routes.assign(1, groupId)).status, 200);
  assert.equal(snapshot(f, 'equipment_tuneup_components'), before, 'idempotent assignments preserve every timestamp');
  assert.equal(snapshot(f, 'tuneup_component_assignment_history'), historyBefore, 'idempotent assignments do not invent component changes');
  for (const kind of ['starting_batteries','agm_batteries']) assert.equal((await routes.createGroup(kind, `Alternate ${kind}`)).status, 200);
  response = await routes.groups(); data = await response.json();
  assert.ok(data.groups.some(group => group.kind === 'starting_batteries' && group.name === 'Alternate starting_batteries'));
  assert.ok(data.groups.some(group => group.kind === 'agm_batteries' && group.name === 'Alternate agm_batteries'));
});

test('generic Batteries history belongs only to Starting and AGM retains its own baseline and 180-day interval', async t => {
  const {f} = await dual(t);
  f.history(1, {item: 'Batteries', date: '2025-12-15', mileage: 90000});
  let rows = await batteryRows(f);
  let starting = rows.find(row => row.rule_id === 16), agm = rows.find(row => row.rule_id === 17);
  assert.equal(starting.baselineDate, '2025-12-15'); assert.equal(starting.nextDate, '2026-12-15');
  assert.equal(starting.time_interval_days, 365);
  assert.equal(agm.baselineDate, null); assert.equal(agm.baselineMileage, null); assert.equal(agm.status, 'Needs baseline');
  f.history(1, {item: 'AGM Batteries', date: '2026-03-01', mileage: 100000});
  rows = await batteryRows(f); starting = rows.find(row => row.rule_id === 16); agm = rows.find(row => row.rule_id === 17);
  assert.equal(starting.baselineDate, '2025-12-15'); assert.equal(starting.nextDate, '2026-12-15');
  assert.equal(agm.baselineDate, '2026-03-01'); assert.equal(agm.nextDate, '2026-08-28');
  assert.equal(agm.time_interval_days, 180); assert.equal(agm.status, 'Due / overdue');
});

test('a battery override affects only its own battery rule and leaves the other assignment and baseline unchanged', async t => {
  const {f,routes} = await dual(t);
  f.history(1, {item: 'Batteries', date: '2025-01-01', mileage: 90000});
  f.history(1, {item: 'AGM Batteries', date: '2026-01-01', mileage: 100000});
  const rows = await batteryRows(f), starting = rows.find(row => row.rule_id === 16), agm = rows.find(row => row.rule_id === 17);
  assert.equal((await routes.override('starting_batteries', starting.assigned_at)).status, 200);
  const after = await batteryRows(f);
  assert.equal(after.find(row => row.rule_id === 16).time_interval_days, 400);
  assert.deepEqual(after.find(row => row.rule_id === 17), agm);
  assert.equal(f.count('tuneup_unit_overrides'), 1);
});

for (const [workingKind, replaceKind] of [['starting_batteries','agm_batteries'],['agm_batteries','starting_batteries']]) {
  test(`open ${workingKind} work blocks only its own replacement and completion leaves ${replaceKind} service independent`, async t => {
    const {f,routes} = await dual(t);
    f.history(1, {item: 'Batteries', date: '2025-01-01', mileage: 90000});
    f.history(1, {item: 'AGM Batteries', date: '2025-01-01', mileage: 90000});
    const rows = await batteryRows(f), working = rows.find(row => row.rule_id === batteries[workingKind].ruleId), other = rows.find(row => row.rule_id === batteries[replaceKind].ruleId);
    const repairId = Number((await f.createTuneupWorkOrder(f.db, working, 1)).replace('repair-', ''));
    f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(repairId);
    let response = await routes.replace(workingKind, working.assigned_at);
    assert.equal(response.status, 400); assert.match((await response.json()).error, /outstanding linked/);
    assert.equal(f.count('tuneup_component_replacements'), 0);
    response = await routes.replace(replaceKind, other.assigned_at); assert.equal(response.status, 200);
    let after = await batteryRows(f), replaced = after.find(row => row.rule_id === other.rule_id);
    assert.notEqual(replaced.assigned_at, other.assigned_at); assert.equal(replaced.baselineDate, '2026-12-01');
    assert.equal(replaced.baselineMileage, 120000); assert.ok(replaced.replacementBaselineId);
    assert.equal(after.find(row => row.rule_id === working.rule_id).assigned_at, working.assigned_at);
    assert.equal(after.find(row => row.rule_id === working.rule_id).baselineDate, working.baselineDate);
    await f.prepareTuneupCompletion(f.db, repairId, 7, {tuneupServiceDate: '2026-12-01', tuneupServiceMileage: '120000'});
    f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(repairId);
    after = await batteryRows(f);
    const completed = after.find(row => row.rule_id === working.rule_id);
    assert.equal(completed.baselineRepairId, repairId); assert.equal(completed.assigned_at, working.assigned_at);
    assert.deepEqual(after.find(row => row.rule_id === other.rule_id), replaced);
    assert.equal(f.count('tuneup_service_completions'), 1);
    assert.equal(f.sqlite.prepare('SELECT rule_id FROM tuneup_service_completions').get().rule_id, working.rule_id);
    assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  });
}
