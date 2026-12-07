import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, productionModules} from './helpers/tuneup-fixture.mjs';

const requestId = () => crypto.randomUUID();
const saved = (f, table) => JSON.stringify(f.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
async function accepted(response) {
  const data = await response.json();
  assert.ok(response.status >= 200 && response.status < 300, JSON.stringify(data));
  return data;
}
async function rejected(response) {
  const data = await response.json();
  assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(data));
  assert.ok(data.error);
  return data;
}

function setup(t) {
  const f = fixture(); t.after(() => f.close());
  f.addTruck(1,120000,{unit:'516(SC)'});
  let user = {id:1,role:'manager',displayName:'Test Manager'};
  const load = productionModules({
    'cloudflare:workers':{env:{DB:f.db}},
    '@/lib/auth':{getSessionUser:async()=>user},
  });
  const groups = load('app/api/tuneup-groups/route.ts');
  const baselines = load('app/api/tuneup-baselines/route.ts');
  const request = (path, body) => new Request(`https://test.invalid/api/${path}`, {
    method:body === undefined ? 'GET' : 'POST', headers:{'content-type':'application/json'},
    ...(body === undefined ? {} : {body:JSON.stringify(body)}),
  });
  const post = body => groups.POST(request('tuneup-groups',body));
  const baseline = body => baselines.POST(request('tuneup-baselines',body));
  const row = async (equipmentId,ruleId) => (await f.rows()).find(item=>item.equipment_id===equipmentId&&item.rule_id===ruleId);
  return {
    ...f, post, baseline, row,
    user(value) { user = value; },
    get: () => groups.GET(request('tuneup-groups')),
    replace: body => load('app/api/tuneup-replacements/route.ts').POST(request('tuneup-replacements',body)),
    async create(name='Cabin air filter', fields={}) {
      return accepted(await post({action:'create_service',requestId:requestId(),name,miles:'10000',days:'',warningMiles:'1000',warningDays:'0',...fields}));
    },
    async assign(equipmentId,groupId) { return accepted(await post({action:'assign',equipmentId,groupId})); },
    async preview(selector) { return (await accepted(await post({action:'preview_assign',...selector}))).preview; },
    apply(selector,previewVersion,id=requestId(),confirm=true) {
      return post({action:'apply_assign',...selector,previewVersion,requestId:id,confirm});
    },
    async baselineBody(equipmentId,ruleId,fields={}) {
      const current = await row(equipmentId,ruleId); assert.ok(current);
      return {
        action:'save_baseline',requestId:requestId(),equipmentId,ruleId,assignmentAt:current.assigned_at,
        expectedBaselineVersion:current.baselineVersion,expectedRuleVersion:current.ruleVersion,
        serviceDate:'2026-11-01',mileage:'100000',notes:'Verified from the original service record',confirm:true,...fields,
      };
    },
  };
}

test('catalog migration preserves the nine existing types and populated maintenance relationships', t => {
  const f = fixture({through:188}); t.after(()=>f.close()); f.addTruck(1);
  const kinds=['air_dryer','heater','starting_batteries','agm_batteries','power_steering','differential','general'];
  for (let index=0; index<kinds.length; index++) {
    f.sqlite.prepare('INSERT INTO tuneup_component_groups(id,kind,name) VALUES(?,?,?)').run(index+3,kinds[index],kinds[index]);
    f.sqlite.prepare('INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(1,?,?,?)').run(kinds[index],index+3,`original-${kinds[index]}`);
  }
  f.sqlite.exec(`INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(1,'transmission',2,'original-transmission');
    INSERT INTO repairs(id,equipment_id,title,status,source) VALUES(10,1,'Valve adjustment','Assigned','tuneup');
    INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at) VALUES(1,1,'["2026-01-01","2025-01-01",90000,null,null]',10,1,'2026-01-01');
    INSERT INTO tuneup_completion_intents(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by) VALUES(10,1,1,'2026-01-01','2026-11-01',100000,7);
    UPDATE repairs SET status='Completed' WHERE id=10;
    INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,reason,updated_by) VALUES(1,1,'2026-01-01',15000,'Existing override',1);`);
  const tables=['tuneup_component_groups','equipment_tuneup_components','tuneup_repair_cycles','tuneup_service_completions','tuneup_unit_overrides','repairs','tuneup_automation_settings'];
  const before=new Map(tables.map(table=>[table,saved(f,table)]));
  f.migrate('0189_tuneup_self_service.sql');
  for (const [table,data] of before) assert.equal(saved(f,table),data,`${table} is preserved`);
  assert.deepEqual(f.sqlite.prepare('SELECT kind FROM tuneup_component_types ORDER BY kind').all().map(row=>row.kind),[...kinds,'engine','transmission'].sort());
  assert.ok(f.sqlite.prepare('SELECT version FROM tuneup_component_rules').all().every(row=>row.version==='1'));
  assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.throws(()=>f.sqlite.exec("INSERT INTO tuneup_component_groups(kind,name) VALUES('unregistered_type','Invalid group')"),/FOREIGN KEY/);
});

test('managers create an independent service atomically with a dynamic type and stable idempotent result', async t => {
  const f=setup(t),id=requestId();
  const body={action:'create_service',requestId:id,name:'Cabin air filter',miles:'10000',days:'180',warningMiles:'1000',warningDays:'10'};
  const first=await accepted(await f.post(body));
  assert.ok(first.kind); assert.ok(Number.isSafeInteger(first.groupId)); assert.ok(Number.isSafeInteger(first.ruleId));
  const config=await accepted(await f.get());
  assert.ok(config.types.some(type=>type.kind===first.kind&&type.label==='Cabin air filter'&&type.active===1));
  assert.ok(config.groups.some(group=>group.id===first.groupId&&group.kind===first.kind));
  assert.ok(config.rules.some(rule=>rule.id===first.ruleId&&rule.group_id===first.groupId&&rule.version));
  const state=saved(f,'tuneup_component_groups')+saved(f,'tuneup_component_rules')+saved(f,'tuneup_configuration_events');
  const retry=await accepted(await f.post(body));
  assert.equal(retry.kind,first.kind); assert.equal(retry.groupId,first.groupId); assert.equal(retry.ruleId,first.ruleId);
  assert.equal(saved(f,'tuneup_component_groups')+saved(f,'tuneup_component_rules')+saved(f,'tuneup_configuration_events'),state);
  await rejected(await f.post({...body,name:'Changed request payload'}));
  assert.equal(f.count('repairs'),0); assert.equal((await f.previewTuneupAutomation(f.db)).enabled,false);
});

test('new service validation, duplicate names across types, and write failures leave no orphaned catalog records', async t => {
  const f=setup(t);
  const counts=()=>[f.count('tuneup_component_types'),f.count('tuneup_component_groups'),f.count('tuneup_component_rules'),f.count('tuneup_configuration_events')];
  const initial=counts();
  await rejected(await f.post({action:'create_service',requestId:requestId(),name:'Invalid interval',miles:'',days:''}));
  assert.deepEqual(counts(),initial);
  const failed={action:'create_service',requestId:requestId(),name:'Cabin air filter',miles:'10000',days:''};
  f.failBatch(1); await rejected(await f.post(failed)); f.failBatch(-1);
  assert.deepEqual(counts(),initial);
  const created=await accepted(await f.post(failed));
  const once=counts();
  await rejected(await f.post({action:'create_service',requestId:requestId(),name:'  CABIN AIR FILTER  ',miles:'10000',days:''}));
  assert.deepEqual(counts(),once);
  await accepted(await f.post({action:'group',kind:created.kind,name:'Alternate filter model'}));
  const group=(await accepted(await f.get())).groups.find(item=>item.name==='Alternate filter model');
  const variant=await f.create('Cabin air filter',{groupId:group.id});
  assert.equal(variant.groupId,group.id); assert.notEqual(variant.ruleId,created.ruleId);
  assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('concurrent retries share one service, bulk assignment, and verified-baseline receipt', async t => {
  const f=setup(t);
  const create={action:'create_service',requestId:requestId(),name:'Cabin air filter',miles:'10000',days:''};
  const services=await Promise.all([f.post(create),f.post(create)].map(response=>response.then(accepted)));
  assert.deepEqual(services[0],services[1]);
  const service=services[0];
  assert.equal(f.count('tuneup_component_rules'),3);
  const selector={groupId:service.groupId,scope:'all',mode:'fill_empty'},preview=await f.preview(selector),assignId=requestId();
  const assignments=await Promise.all([f.apply(selector,preview.version,assignId),f.apply(selector,preview.version,assignId)].map(response=>response.then(accepted)));
  assert.deepEqual(assignments[0],assignments[1]);
  assert.equal(f.count('tuneup_component_assignment_history'),1);
  const baseline=await f.baselineBody(1,service.ruleId);
  const baselines=await Promise.all([f.baseline(baseline),f.baseline(baseline)].map(response=>response.then(accepted)));
  assert.deepEqual(baselines[0],baselines[1]);
  assert.equal(f.count('tuneup_verified_baselines'),1);
  assert.equal(f.count('tuneup_configuration_requests'),3);
  assert.equal(f.count('tuneup_configuration_events'),3);
  assert.deepEqual(f.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('self-service mutations remain manager/admin only and cannot change data for other roles', async t => {
  const f=setup(t);
  for (const role of ['mechanic','viewer','dispatch',null]) {
    f.user(role?{id:7,role}:null);
    for (const action of ['create_service','update_rule','preview_assign','apply_assign']) {
      const response=await f.post({action,requestId:requestId(),name:'Unauthorized service'});
      assert.equal(response.status,403);
    }
    assert.equal((await f.baseline({action:'save_baseline',requestId:requestId()})).status,403);
  }
  assert.equal(f.count('tuneup_configuration_events'),0);
  assert.equal(f.count('tuneup_verified_baselines'),0);
  f.user({id:1,role:'admin'}); assert.ok((await f.create()).ruleId);
});

test('interval editing preserves rule identity and history, invalidates affected approvals, and rejects stale versions', async t => {
  const f=setup(t); f.history(1); await f.approve(1);
  f.addTruck(2); f.history(2);
  f.sqlite.exec("INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,reason,updated_by) VALUES(2,1,'2026-01-01',15000,'Verified override',1)");
  const data=await accepted(await f.get()),rule=data.rules.find(item=>item.id===1);
  const body={action:'update_rule',requestId:requestId(),ruleId:1,expectedVersion:rule.version,miles:'20000',days:'',warningMiles:'1000',warningDays:'0'};
  const history=saved(f,'tuneup_import_history'),overrides=saved(f,'tuneup_unit_overrides');
  await accepted(await f.post(body));
  assert.equal(f.sqlite.prepare('SELECT mileage_interval FROM tuneup_component_rules WHERE id=1').get().mileage_interval,20000);
  assert.equal(f.count('tuneup_component_rules'),2);
  assert.equal(saved(f,'tuneup_import_history'),history); assert.equal(saved(f,'tuneup_unit_overrides'),overrides);
  assert.equal((await f.row(2,1)).mileage_interval,15000);
  assert.equal((await f.previewTuneupAutomation(f.db)).rows.find(item=>item.equipment_id===1).approved,false);
  await rejected(await f.post({...body,requestId:requestId(),miles:'30000'}));
  assert.equal((await f.row(1,1)).mileage_interval,20000);
});

test('bulk preview is read-only and precisely selects all, SC, DC, and selected eligible trucks', async t => {
  const f=setup(t),service=await f.create();
  for (const [id,unit,values] of [
    [2,'452(DC)',{}],[3,'550 ( sc )',{}],[4,'School Truck370(DC)',{}],
    [5,'425(DC1TANK)',{}],[6,'303',{}],[7,'700(SC)',{active:0}],
    [8,'800(DC)',{archivedAt:'2026-12-01'}],[9,'900(SC)',{mergedInto:1}],[10,'100(SC)',{type:'trailer'}],
  ]) f.addTruck(id,120000,{unit,...values});
  const before=saved(f,'equipment_tuneup_components')+saved(f,'tuneup_component_assignment_history')+saved(f,'tuneup_configuration_events');
  const selector={groupId:service.groupId,mode:'fill_empty'};
  for (const [scope,expected] of [['all',[1,2,3,4,5,6]],['SC',[1,3]],['DC',[2,4]]]) {
    const preview=await f.preview({...selector,scope});
    assert.ok(preview.version); assert.deepEqual(preview.rows.map(row=>row.equipmentId).sort((a,b)=>a-b),expected);
    assert.ok(preview.rows.every(row=>row.status==='add'));
  }
  const selected=await f.preview({...selector,scope:'selected',equipmentIds:[6,1,6]});
  assert.deepEqual(selected.rows.map(row=>row.equipmentId).sort((a,b)=>a-b),[1,6]);
  assert.equal(saved(f,'equipment_tuneup_components')+saved(f,'tuneup_component_assignment_history')+saved(f,'tuneup_configuration_events'),before);
});

test('fill-empty bulk apply preserves conflicts, unchanged assignment timestamps, and receipt replay without duplicate audit', async t => {
  const f=setup(t),service=await f.create(); f.addTruck(2); f.addTruck(3);
  await accepted(await f.post({action:'group',kind:service.kind,name:'Different actual model'}));
  const other=(await accepted(await f.get())).groups.find(group=>group.name==='Different actual model');
  f.sqlite.prepare('INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(?,?,?,?)').run(2,service.kind,service.groupId,'keep-matching');
  f.sqlite.prepare('INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(?,?,?,?)').run(3,service.kind,other.id,'keep-conflict');
  const selector={groupId:service.groupId,scope:'selected',equipmentIds:[1,2,3],mode:'fill_empty'};
  const preview=await f.preview(selector),states=new Map(preview.rows.map(row=>[row.equipmentId,row.status]));
  assert.equal(states.get(1),'add'); assert.equal(states.get(2),'unchanged'); assert.equal(states.get(3),'conflict');
  const before=saved(f,'equipment_tuneup_components');
  await rejected(await f.apply(selector,preview.version,requestId(),false)); assert.equal(saved(f,'equipment_tuneup_components'),before);
  const id=requestId(); await accepted(await f.apply(selector,preview.version,id));
  const assignments=f.sqlite.prepare('SELECT * FROM equipment_tuneup_components WHERE kind=? ORDER BY equipment_id').all(service.kind);
  assert.equal(assignments.length,3); assert.equal(assignments[0].group_id,service.groupId);
  assert.equal(assignments[1].assigned_at,'keep-matching'); assert.equal(assignments[2].assigned_at,'keep-conflict'); assert.equal(assignments[2].group_id,other.id);
  const histories=f.count('tuneup_component_assignment_history'),events=f.count('tuneup_configuration_events');
  assert.equal(histories,1); assert.equal(f.count('tuneup_component_replacements'),0);
  await accepted(await f.apply(selector,preview.version,id));
  assert.equal(f.count('tuneup_component_assignment_history'),histories); assert.equal(f.count('tuneup_configuration_events'),events);
  await rejected(await f.apply({...selector,equipmentIds:[1]},preview.version,id));
});

for (const changed of ['equipment eligibility','new roster member','assignment generation','group availability']) {
  test(`bulk application atomically rejects a preview changed by ${changed} immediately before writing`, async t => {
    const f=setup(t),service=await f.create(); f.addTruck(2);
    const selector={groupId:service.groupId,scope:'all',mode:'fill_empty'},preview=await f.preview(selector);
    const history=saved(f,'tuneup_component_assignment_history'),events=saved(f,'tuneup_configuration_events');
    f.beforeBatch(()=>{
      if(changed==='equipment eligibility') f.sqlite.exec('UPDATE equipment SET active=0 WHERE id=2');
      if(changed==='new roster member') f.addTruck(3);
      if(changed==='assignment generation') f.sqlite.prepare('INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(2,?,?,?)').run(service.kind,service.groupId,'concurrent-assignment');
      if(changed==='group availability') f.sqlite.prepare('UPDATE tuneup_component_groups SET active=0 WHERE id=?').run(service.groupId);
    });
    await rejected(await f.apply(selector,preview.version));
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM equipment_tuneup_components WHERE equipment_id=1 AND kind=?').get(service.kind).n,0);
    assert.equal(saved(f,'tuneup_component_assignment_history'),history); assert.equal(saved(f,'tuneup_configuration_events'),events);
  });
}

test('bulk replacement is blocked by linked open work and rolls back earlier targets if work opens after preview', async t => {
  const f=setup(t),service=await f.create(); f.addTruck(2);
  await f.assign(1,service.groupId); await f.assign(2,service.groupId);
  await accepted(await f.post({action:'group',kind:service.kind,name:'Replacement model'}));
  const other=(await accepted(await f.get())).groups.find(group=>group.name==='Replacement model');
  const selector={groupId:other.id,scope:'all',mode:'replace_existing'},preview=await f.preview(selector);
  const before=saved(f,'equipment_tuneup_components'),history=saved(f,'tuneup_component_assignment_history'),events=saved(f,'tuneup_configuration_events');
  f.beforeBatch(()=>{
    const assignment=f.sqlite.prepare('SELECT assigned_at FROM equipment_tuneup_components WHERE equipment_id=2 AND kind=?').get(service.kind);
    f.sqlite.exec("INSERT INTO repairs(id,equipment_id,title,status,source) VALUES(99,2,'Open service','Assigned','tuneup')");
    f.sqlite.prepare('INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at) VALUES(2,?,?,99,1,?)')
      .run(service.ruleId,'concurrent-service',assignment.assigned_at);
  });
  await rejected(await f.apply(selector,preview.version));
  assert.equal(saved(f,'equipment_tuneup_components'),before); assert.equal(saved(f,'tuneup_component_assignment_history'),history);
  assert.equal(saved(f,'tuneup_configuration_events'),events);
  const blocked=await f.preview(selector); assert.equal(blocked.rows.find(row=>row.equipmentId===2).status,'blocked');
  await rejected(await f.apply(selector,blocked.version));
  assert.equal(saved(f,'equipment_tuneup_components'),before);
});

test('failed bulk transactions leave neither assignments nor audit entries and the request can be retried safely', async t => {
  const f=setup(t),service=await f.create(); f.addTruck(2);
  const selector={groupId:service.groupId,scope:'all',mode:'fill_empty'},preview=await f.preview(selector),id=requestId();
  const assignments=saved(f,'equipment_tuneup_components'),history=saved(f,'tuneup_component_assignment_history'),events=saved(f,'tuneup_configuration_events');
  f.failBatch(1); await rejected(await f.apply(selector,preview.version,id)); f.failBatch(-1);
  assert.equal(saved(f,'equipment_tuneup_components'),assignments); assert.equal(saved(f,'tuneup_component_assignment_history'),history);
  assert.equal(saved(f,'tuneup_configuration_events'),events);
  await accepted(await f.apply(selector,preview.version,id));
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM equipment_tuneup_components WHERE kind=?').get(service.kind).n,2);
});

test('a custom service obtains a verified baseline, produces one work order, and then uses actual completed service', async t => {
  const f=setup(t),service=await f.create('Cabin air filter',{days:'30'}); await f.assign(1,service.groupId);
  assert.equal((await f.row(1,service.ruleId)).status,'Needs baseline');
  const body=await f.baselineBody(1,service.ruleId);
  await accepted(await f.baseline(body));
  let row=await f.row(1,service.ruleId);
  assert.equal(row.baselineSource,'verified'); assert.equal(row.baselineDate,'2026-11-01'); assert.equal(row.baselineMileage,100000);
  assert.equal(row.status,'Due / overdue'); assert.ok(row.verifiedBaselineVersion);
  const state=saved(f,'tuneup_verified_baselines'),events=f.count('tuneup_configuration_events');
  await accepted(await f.baseline(body)); assert.equal(saved(f,'tuneup_verified_baselines'),state); assert.equal(f.count('tuneup_configuration_events'),events);
  assert.equal(f.count('tuneup_component_replacements'),0); assert.equal(f.count('tuneup_service_completions'),0);
  const repair=await f.createTuneupWorkOrder(f.db,row,1); assert.equal(await f.createTuneupWorkOrder(f.db,row,1),repair);
  const repairId=Number(repair.replace('repair-',''));
  await rejected(await f.baseline(await f.baselineBody(1,service.ruleId,{notes:'Cannot change open work baseline'})));
  f.sqlite.prepare('INSERT INTO repair_labor_timers(repair_id,user_id) VALUES(?,7)').run(repairId);
  await f.prepareTuneupCompletion(f.db,repairId,7,{tuneupServiceDate:'2026-12-01',tuneupServiceMileage:'120000'});
  f.sqlite.prepare("UPDATE repairs SET status='Completed' WHERE id=?").run(repairId);
  row=await f.row(1,service.ruleId);
  assert.equal(row.baselineSource,'completed'); assert.equal(row.baselineRepairId,repairId); assert.equal(row.baselineMileage,120000);
  assert.equal(row.nextMileage,130000); assert.equal(row.nextDate,'2026-12-31'); assert.equal(row.status,'Current');
  await rejected(await f.baseline(await f.baselineBody(1,service.ruleId,{notes:'Cannot replace completed service evidence'})));
  assert.equal((await f.row(1,service.ruleId)).baselineRepairId,repairId);
});

test('baseline requirements follow mileage-only, date-only, and combined intervals without inventing missing values', async t => {
  const f=setup(t);
  for (const [name,interval,baseline,invalid] of [
    ['Mileage service',{miles:'10000',days:''},{serviceDate:null,mileage:'100000'},{serviceDate:null,mileage:null}],
    ['Calendar service',{miles:'',days:'30'},{serviceDate:'2026-11-01',mileage:null},{serviceDate:null,mileage:null}],
    ['Combined service',{miles:'10000',days:'30'},{serviceDate:'2026-11-01',mileage:'100000'},{serviceDate:'2026-11-01',mileage:null}],
  ]) {
    const service=await f.create(name,interval); await f.assign(1,service.groupId);
    await rejected(await f.baseline(await f.baselineBody(1,service.ruleId,invalid)));
    await accepted(await f.baseline(await f.baselineBody(1,service.ruleId,baseline)));
    const row=await f.row(1,service.ruleId); assert.equal(row.missing,false); assert.equal(row.baselineSource,'verified');
    if(baseline.serviceDate===null) assert.equal(row.baselineDate,null);
    if(baseline.mileage===null) assert.equal(row.baselineMileage,null);
  }
  assert.equal(f.count('tuneup_verified_baselines'),3);
});

for (const reset of [true,false]) {
  test(`verified service cannot predate physical installation when its rule ${reset?'was':'was not'} selected for replacement reset`, async t => {
    const f=setup(t); f.history(1);
    await accepted(await f.replace({
      equipmentId:1,groupId:1,kind:'engine',assignmentAt:'2026-01-01',
      date:'2026-11-15',mileage:'115000',notes:'Installed replacement engine',ruleIds:reset?[1]:[],confirm:true,
    }));
    assert.equal((await f.row(1,1)).baselineSource,reset?'replacement':'none');
    assert.equal(f.count('tuneup_replacement_baselines'),reset?1:0);
    const installation=saved(f,'tuneup_component_replacements');
    const invalid=[
      {serviceDate:'2026-11-14',mileage:'115000'},
      {serviceDate:'2026-11-15',mileage:'114999'},
    ];
    // Both an initial baseline and an edit must retain the installation bounds.
    for (const existing of [false,true]) {
      if(existing) {
        await accepted(await f.baseline(await f.baselineBody(1,1,{serviceDate:'2026-12-01',mileage:'118000'})));
        const row=await f.row(1,1);
        assert.equal(row.baselineSource,'verified'); assert.equal(row.baselineDate,'2026-12-01');
        assert.equal(row.baselineMileage,118000); assert.equal(row.nextMileage,128000);
      }
      const state=saved(f,'tuneup_verified_baselines'),events=saved(f,'tuneup_configuration_events');
      for(const evidence of invalid) {
        const body=await f.baselineBody(1,1,evidence),error=await rejected(await f.baseline(body));
        assert.match(error.error,/installation/i);
        assert.equal(saved(f,'tuneup_verified_baselines'),state);
        assert.equal(saved(f,'tuneup_configuration_events'),events);
        assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM tuneup_configuration_requests WHERE request_id=?').get(body.requestId).n,0);
      }
    }
    assert.equal(saved(f,'tuneup_component_replacements'),installation);
    assert.equal(f.count('tuneup_service_completions'),0);
  });
}

test('an initial assignment accepts legitimate service history older than its setup timestamp', async t => {
  const f=setup(t),service=await f.create('Cabin air filter',{days:'30'}); await f.assign(1,service.groupId);
  const body=await f.baselineBody(1,service.ruleId,{serviceDate:'2026-11-01',mileage:'100000'});
  assert.ok(body.assignmentAt.slice(0,10)>body.serviceDate);
  await accepted(await f.baseline(body));
  const row=await f.row(1,service.ruleId);
  assert.equal(row.assigned_at,body.assignmentAt); assert.equal(row.baselineSource,'verified');
  assert.equal(row.baselineDate,'2026-11-01'); assert.equal(row.baselineMileage,100000);
  assert.equal(f.count('tuneup_component_replacements'),0);
});

test('verified baseline save rechecks installation bounds changed immediately before the write transaction', async t => {
  const f=setup(t);
  await accepted(await f.replace({
    equipmentId:1,groupId:1,kind:'engine',assignmentAt:'2026-01-01',date:'2026-11-15',
    mileage:'115000',notes:'Installed replacement engine',ruleIds:[],confirm:true,
  }));
  const body=await f.baselineBody(1,1,{serviceDate:'2026-11-20',mileage:'116000'});
  const events=saved(f,'tuneup_configuration_events');
  f.beforeBatch(()=>f.sqlite.exec("UPDATE tuneup_component_replacements SET installed_date='2026-11-25' WHERE equipment_id=1"));
  await rejected(await f.baseline(body));
  assert.equal(f.count('tuneup_verified_baselines'),0);
  assert.equal(saved(f,'tuneup_configuration_events'),events);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM tuneup_configuration_requests WHERE request_id=?').get(body.requestId).n,0);
});

test('baseline changes invalidate only the affected automation approval and stale work-order snapshots', async t => {
  const f=setup(t),service=await f.create(); f.history(1); await f.approve(1);
  await f.assign(1,service.groupId); await accepted(await f.baseline(await f.baselineBody(1,service.ruleId)));
  await f.approve(1,service.ruleId); const stale=await f.row(1,service.ruleId),engine=await f.row(1,1);
  await accepted(await f.baseline(await f.baselineBody(1,service.ruleId,{mileage:'99000',notes:'Corrected verified service mileage'})));
  const preview=await f.previewTuneupAutomation(f.db);
  assert.equal(preview.rows.find(row=>row.rule_id===service.ruleId).approved,false);
  assert.equal(preview.rows.find(row=>row.rule_id===1).approved,true);
  assert.deepEqual(await f.row(1,1),engine);
  await assert.rejects(f.createTuneupWorkOrder(f.db,stale,1),/changed|refresh|baseline/i);
  assert.equal(f.count('repairs'),0);
});

test('work-order creation rechecks verified baseline evidence in the same transaction as cycle reservation', async t => {
  const f=setup(t),service=await f.create(); await f.assign(1,service.groupId);
  await accepted(await f.baseline(await f.baselineBody(1,service.ruleId)));
  const row=await f.row(1,service.ruleId);
  f.beforeBatch(()=>f.sqlite.prepare('UPDATE tuneup_verified_baselines SET version=?,mileage=?,notes=? WHERE equipment_id=1 AND rule_id=?')
    .run('concurrent-baseline',115000,'Corrected service evidence',service.ruleId));
  await assert.rejects(f.createTuneupWorkOrder(f.db,row,1),/changed|refresh|baseline/i);
  assert.equal(f.count('repairs'),0); assert.equal(f.count('tuneup_repair_cycles'),0);
  const current=await f.row(1,service.ruleId);
  assert.equal(current.baselineMileage,115000); assert.equal(current.status,'Current');
});

for (const change of ['assignment','rule','baseline','open work']) {
  test(`verified baseline save rejects concurrent ${change} changes inside its write transaction`, async t => {
    const f=setup(t),service=await f.create(); await f.assign(1,service.groupId);
    await accepted(await f.baseline(await f.baselineBody(1,service.ruleId)));
    const body=await f.baselineBody(1,service.ruleId,{notes:'Stale overwrite attempt'}),events=f.count('tuneup_configuration_events');
    f.beforeBatch(()=>{
      if(change==='assignment') f.sqlite.prepare('UPDATE equipment_tuneup_components SET assigned_at=? WHERE equipment_id=1 AND kind=?').run('concurrent-component',service.kind);
      if(change==='rule') f.sqlite.prepare('UPDATE tuneup_component_rules SET version=?,mileage_interval=11000 WHERE id=?').run('concurrent-rule',service.ruleId);
      if(change==='baseline') f.sqlite.prepare('UPDATE tuneup_verified_baselines SET version=?,notes=? WHERE equipment_id=1 AND rule_id=?').run('concurrent-baseline','Concurrent verified record',service.ruleId);
      if(change==='open work') {
        f.sqlite.exec("INSERT INTO repairs(id,equipment_id,title,status,source) VALUES(99,1,'Open custom service','Assigned','tuneup')");
        f.sqlite.prepare('INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at) VALUES(1,?,?,99,1,?)')
          .run(service.ruleId,'concurrent-service',body.assignmentAt);
      }
    });
    await rejected(await f.baseline(body));
    assert.equal(f.count('tuneup_configuration_events'),events);
    assert.notEqual(f.sqlite.prepare('SELECT notes FROM tuneup_verified_baselines WHERE equipment_id=1 AND rule_id=?').get(service.ruleId).notes,'Stale overwrite attempt');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM tuneup_configuration_requests WHERE request_id=?').get(body.requestId).n,0);
  });
}
