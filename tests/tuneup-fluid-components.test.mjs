import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, productionModules} from './helpers/tuneup-fixture.mjs';

const migration = '0188_tuneup_fluid_components.sql';
const fluids = {
  differential: {groupId: 20, ruleId: 19, item: 'differential fluid', miles: 500000},
  power_steering: {groupId: 21, ruleId: 20, item: 'Power Steering Fluid and Filter', miles: 150000},
};
const snapshot = (f, table) => JSON.stringify(f.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
const unitRows = async f => (await f.rows()).filter(row => row.equipment_id === 1);

function legacy(t) {
  const f = fixture({through: 187}); t.after(() => f.close());
  f.addTruck(1, 800000, {unit: '516(SC)'});
  f.addTruck(2, 800000, {unit: '452(DC)'});
  f.addTruck(3, 800000, {unit: '519(SC)'});
  f.sqlite.exec(`
    INSERT INTO tuneup_component_groups(id,kind,name) VALUES
      (15,'air_dryer','Air Dryer'),(16,'heater','Espar'),
      (17,'starting_batteries','Starting Batteries'),(18,'agm_batteries','AGM Batteries'),
      (19,'general','Fifth-wheel cleaning'),(20,'general','Differential Fluid'),(21,'general','Power Steering');
    INSERT INTO tuneup_component_rules(id,group_id,item_name,mileage_interval,time_interval_days) VALUES
      (14,15,'Air dryer',150000,NULL),(15,16,'Espar rebuild',NULL,365),
      (16,17,'Batteries',NULL,365),(17,18,'AGM Batteries',NULL,180),
      (18,19,'Fifth-wheel cleaning',NULL,120),
      (19,20,'differential fluid',500000,NULL),(20,21,'Power Steering Fluid and Filter',150000,NULL);
    INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES
      (1,'transmission',2,'existing-transmission'),(1,'air_dryer',15,'existing-dryer'),
      (1,'heater',16,'existing-espar'),(1,'starting_batteries',17,'existing-starting'),
      (1,'agm_batteries',18,'existing-agm'),(3,'general',19,'unrelated-general');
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
    method: body === undefined ? 'GET' : 'POST', headers: {'content-type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  const groups = load('app/api/tuneup-groups/route.ts');
  const overrides = load('app/api/tuneup-overrides/route.ts');
  const replacements = load('app/api/tuneup-replacements/route.ts');
  return {
    groups: () => groups.GET(request('tuneup-groups')),
    assign: (equipmentId, groupId) => groups.POST(request('tuneup-groups', {action:'assign', equipmentId, groupId})),
    createGroup: (kind, name) => groups.POST(request('tuneup-groups', {action:'group', kind, name})),
    override: (kind, assignmentAt) => overrides.POST(request('tuneup-overrides', {
      action:'save', equipmentId:1, ruleId:fluids[kind].ruleId, assignmentAt,
      miles:'600000', days:'', warningMiles:'0', warningDays:'0', reason:'Verified fluid interval',
    })),
    replace: (kind, assignmentAt) => replacements.POST(request('tuneup-replacements', {
      equipmentId:1, kind, groupId:fluids[kind].groupId, assignmentAt,
      date:'2026-12-01', mileage:'800000', notes:'Confirmed component and fluid replacement',
      ruleIds:[fluids[kind].ruleId], confirm:true,
    })),
  };
}

async function configured(t) {
  const f = legacy(t); migrate(f); const routes = api(f);
  for (const groupId of [19,20,21]) assert.equal((await routes.assign(1, groupId)).status, 200);
  for (const item of ['Valve adjustment','Transmission fluid','Air dryer','Espar rebuild','Batteries','AGM Batteries','Fifth-wheel cleaning']) {
    f.history(1, {item, date:'2025-01-01', mileage:100000});
  }
  return {f,routes};
}

async function complete(f, row, date = '2026-12-01', mileage = 800000) {
  const repairId = Number((await f.createTuneupWorkOrder(f.db, row, 1)).replace('repair-', ''));
  f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(repairId);
  await f.prepareTuneupCompletion(f.db, repairId, 7, {tuneupServiceDate:date, tuneupServiceMileage:String(mileage)});
  f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(repairId);
  f.sqlite.prepare('DELETE FROM repair_labor_timers WHERE repair_id=?').run(repairId);
  return repairId;
}

test('fluid migration preserves existing component types, assignment generations, records, and valid foreign keys', async t => {
  const f = legacy(t);
  f.sqlite.exec(`
    INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES
      (1,'general',20,'differential-before-install'),(2,'general',21,'power-steering-original');
    INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at)
      VALUES(1,'starting_batteries',NULL,17,1,'2026-01-01'),(1,'agm_batteries',NULL,18,1,'2026-01-01'),
        (2,'general',NULL,21,1,'2026-01-02'),(3,'general',NULL,19,1,'2026-01-03');
    INSERT INTO tuneup_component_replacements(id,equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,notes,recorded_by)
      VALUES(10,1,'general',20,20,'differential-before-install','differential-installed','2025-01-01',100000,'Existing differential installation',1);
    INSERT INTO tuneup_replacement_baselines(replacement_id,rule_id) VALUES(10,19);
    INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,reason,updated_by)
      VALUES(1,19,'differential-installed',550000,'Existing differential override',1);
  `);
  f.history(2, {item:fluids.power_steering.item, date:'2025-01-01', mileage:100000});
  const completedId = 1, openId = 2;
  f.sqlite.exec(`INSERT INTO repairs(id,equipment_id,title,status,source) VALUES
      (1,1,'differential fluid','Assigned','tuneup'),(2,2,'Power Steering Fluid and Filter','Assigned','tuneup');
    INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at) VALUES
      (1,19,'["differential-installed","2025-01-01",100000,null,10]',1,1,'differential-installed'),
      (2,20,'["power-steering-original","2025-01-01",100000,null,null]',2,1,'power-steering-original');
    INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(1,7),(2,7);
    INSERT INTO tuneup_completion_intents(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by) VALUES
      (1,1,19,'differential-installed','2026-06-01',700000,7),(2,2,20,'power-steering-original','2026-11-01',800000,7);
    UPDATE repairs SET status='Completed' WHERE id=1;
    INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by) VALUES(2,20,'existing approval',1);`);
  const stableTables = ['tuneup_component_rules','tuneup_import_history','tuneup_repair_cycles','tuneup_service_completions',
    'tuneup_completion_intents','tuneup_unit_overrides','tuneup_replacement_baselines','repairs',
    'tuneup_automation_approvals','tuneup_automation_events','tuneup_automation_settings'];
  const before = new Map(stableTables.map(table => [table,snapshot(f,table)]));
  const assignments = f.sqlite.prepare('SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components ORDER BY equipment_id,group_id').all();
  const groups = f.sqlite.prepare('SELECT id,name,active FROM tuneup_component_groups ORDER BY id').all();
  const priorKinds = f.sqlite.prepare('SELECT id,kind FROM tuneup_component_groups WHERE id NOT IN (20,21) ORDER BY id').all();
  const history = f.sqlite.prepare('SELECT * FROM tuneup_component_assignment_history ORDER BY id').all();
  const replacement = f.sqlite.prepare('SELECT * FROM tuneup_component_replacements WHERE id=10').get();
  migrate(f);
  assert.deepEqual(f.sqlite.prepare('SELECT id,name,active FROM tuneup_component_groups ORDER BY id').all(),groups);
  assert.deepEqual(f.sqlite.prepare('SELECT id,kind FROM tuneup_component_groups WHERE id NOT IN (20,21) ORDER BY id').all(),priorKinds);
  assert.deepEqual(f.sqlite.prepare('SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components ORDER BY equipment_id,group_id').all(),assignments);
  for (const [table,rows] of before) assert.equal(snapshot(f,table),rows,`${table} is preserved`);
  assert.equal(f.sqlite.prepare('SELECT kind FROM tuneup_component_groups WHERE id=20').get().kind,'differential');
  assert.equal(f.sqlite.prepare('SELECT kind FROM tuneup_component_groups WHERE id=21').get().kind,'power_steering');
  const changedHistory = f.sqlite.prepare('SELECT * FROM tuneup_component_assignment_history ORDER BY id').all();
  assert.deepEqual(changedHistory.map(({kind,...row})=>row),history.map(({kind,...row})=>row));
  assert.deepEqual(changedHistory.filter(row=>[17,18].includes(row.new_group_id)),history.filter(row=>[17,18].includes(row.new_group_id)));
  const changedReplacement = f.sqlite.prepare('SELECT * FROM tuneup_component_replacements WHERE id=10').get();
  assert.equal(changedReplacement.kind,'differential');
  assert.deepEqual({...changedReplacement,kind:replacement.kind},{...replacement});
  f.advanceToLatest();
  const row = (await f.rows()).find(item=>item.equipment_id===1&&item.rule_id===19);
  assert.equal(row.baselineRepairId,completedId); assert.equal(row.assigned_at,'differential-installed');
  assert.equal(row.mileage_interval,550000); assert.equal(row.nextMileage,1250000);
  f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(openId);
  assert.equal(f.sqlite.prepare('SELECT assignment_at FROM tuneup_service_completions WHERE repair_id=?').get(openId).assignment_at,'power-steering-original');
  assert.equal((await f.preview()).enabled,false);
});

test('both fluid components coexist with both batteries, Espar, dryer, engine, transmission, and General assignments', async t => {
  const {f,routes} = await configured(t);
  const response = await routes.groups(); assert.equal(response.status,200);
  const data = await response.json();
  assert.deepEqual(data.assignments.filter(row=>row.equipment_id===1).map(row=>row.kind).sort(),
    ['agm_batteries','air_dryer','differential','engine','general','heater','power_steering','starting_batteries','transmission']);
  const before = snapshot(f,'equipment_tuneup_components'), history = snapshot(f,'tuneup_component_assignment_history');
  for (const groupId of [15,16,17,18,19,20,21]) assert.equal((await routes.assign(1,groupId)).status,200);
  assert.equal(snapshot(f,'equipment_tuneup_components'),before);
  assert.equal(snapshot(f,'tuneup_component_assignment_history'),history);
  for (const kind of ['differential','power_steering']) assert.equal((await routes.createGroup(kind,`Alternate ${kind}`)).status,200);
});

test('fluid histories and mileage intervals remain distinct, and a differential override does not change other schedules', async t => {
  const {f,routes} = await configured(t);
  f.sqlite.exec('UPDATE equipment SET current_mileage=600000 WHERE id=1');
  f.history(1,{item:fluids.differential.item,date:'2025-01-01',mileage:100000});
  let rows = await unitRows(f);
  assert.equal(rows.find(row=>row.rule_id===19).nextMileage,600000);
  assert.equal(rows.find(row=>row.rule_id===20).status,'Needs baseline');
  assert.equal(rows.find(row=>row.rule_id===20).baselineMileage,null);
  f.history(1,{item:fluids.power_steering.item,date:'2026-01-01',mileage:550000});
  rows = await unitRows(f);
  const differential = rows.find(row=>row.rule_id===19), steering = rows.find(row=>row.rule_id===20);
  assert.equal(differential.mileage_interval,500000); assert.equal(differential.status,'Due / overdue');
  assert.equal(steering.mileage_interval,150000); assert.equal(steering.nextMileage,700000); assert.equal(steering.status,'Current');
  assert.equal((await routes.override('differential',differential.assigned_at)).status,200);
  const after = await unitRows(f);
  assert.equal(after.find(row=>row.rule_id===19).nextMileage,700000);
  assert.deepEqual(after.filter(row=>row.rule_id!==19),rows.filter(row=>row.rule_id!==19));
});

for (const [workingKind,otherKind] of [['differential','power_steering'],['power_steering','differential']]) {
  test(`open ${workingKind} work and its service reset remain isolated from ${otherKind} and the existing components`, async t => {
    const {f,routes} = await configured(t);
    for (const fluid of Object.values(fluids)) f.history(1,{item:fluid.item,date:'2025-01-01',mileage:100000});
    let rows = await unitRows(f);
    const working = rows.find(row=>row.rule_id===fluids[workingKind].ruleId), other = rows.find(row=>row.rule_id===fluids[otherKind].ruleId);
    const id = Number((await f.createTuneupWorkOrder(f.db,working,1)).replace('repair-',''));
    f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(id);
    let response = await routes.replace(workingKind,working.assigned_at);
    assert.equal(response.status,400); assert.match((await response.json()).error,/outstanding linked/);
    response = await routes.replace(otherKind,other.assigned_at); assert.equal(response.status,200);
    rows = await unitRows(f);
    const untouched = rows.filter(row=>row.rule_id!==working.rule_id);
    await f.prepareTuneupCompletion(f.db,id,7,{tuneupServiceDate:'2026-12-01',tuneupServiceMileage:'800000'});
    f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(id);
    const after = await unitRows(f), completed = after.find(row=>row.rule_id===working.rule_id);
    assert.equal(completed.baselineRepairId,id); assert.equal(completed.nextMileage,800000+fluids[workingKind].miles);
    assert.equal(completed.assigned_at,working.assigned_at);
    assert.deepEqual(after.filter(row=>row.rule_id!==working.rule_id),untouched);
    assert.equal(f.count('tuneup_service_completions'),1);
    assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  });
}

test('existing Starting and AGM battery jobs still complete independently after the fluid schema migration', async t => {
  const {f} = await configured(t);
  for (const fluid of Object.values(fluids)) f.history(1,{item:fluid.item,date:'2025-01-01',mileage:100000});
  const before = (await unitRows(f)).filter(row=>![16,17].includes(row.rule_id));
  for (const ruleId of [16,17]) {
    const row = (await unitRows(f)).find(item=>item.rule_id===ruleId);
    const id = await complete(f,row);
    assert.equal((await unitRows(f)).find(item=>item.rule_id===ruleId).baselineRepairId,id);
  }
  assert.deepEqual((await unitRows(f)).filter(row=>![16,17].includes(row.rule_id)),before);
  assert.equal(f.count('tuneup_service_completions'),2);
});

test('fluid reclassification retains existing battery history markers without inventing General component changes', async t => {
  const f = legacy(t);
  f.sqlite.exec(`
    INSERT INTO tuneup_component_assignment_history(id,equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at) VALUES
      (30,1,'general',17,20,1,'2026-01-01'),
      (31,1,'starting_batteries',17,20,1,'2026-01-01'),
      (32,2,'general',20,21,1,'2026-02-01'),
      (33,3,'starting_batteries',20,17,1,'2026-03-01'),
      (34,3,'general',20,17,1,'2026-03-01');
  `);
  migrate(f);
  const battery = f.sqlite.prepare('SELECT * FROM tuneup_component_assignment_history WHERE id=31').get();
  assert.equal(battery.kind,'starting_batteries'); assert.equal(battery.changed_at,'2026-01-01');
  const bridge = f.sqlite.prepare('SELECT kind FROM tuneup_component_assignment_history WHERE equipment_id=1 AND old_group_id=17 AND new_group_id=20 ORDER BY kind').all();
  assert.deepEqual(bridge.map(row=>row.kind),['differential','starting_batteries']);
  const fluidsHistory = f.sqlite.prepare('SELECT kind FROM tuneup_component_assignment_history WHERE equipment_id=2 AND old_group_id=20 AND new_group_id=21 ORDER BY kind').all();
  assert.deepEqual(fluidsHistory.map(row=>row.kind),['differential','power_steering']);
  const departing = f.sqlite.prepare('SELECT kind FROM tuneup_component_assignment_history WHERE equipment_id=3 AND old_group_id=20 AND new_group_id=17 ORDER BY kind').all();
  assert.deepEqual(departing.map(row=>row.kind),['differential','starting_batteries']);
});
