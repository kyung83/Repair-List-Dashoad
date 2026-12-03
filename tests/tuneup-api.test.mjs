import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, productionModules} from './helpers/tuneup-fixture.mjs';

function setup(t) {
  const f = fixture(); t.after(() => f.close()); f.addTruck(1); f.history(1);
  let user = {id: 1, role: 'manager'};
  const load = productionModules({
    'cloudflare:workers': {env: {DB: f.db}},
    '@/lib/auth': {getSessionUser: async () => user},
  });
  const automation = load('app/api/tuneup-automation/route.ts');
  const workOrders = load('app/api/tuneup-work-orders/route.ts');
  const due = load('app/api/tuneup-due/route.ts');
  const groups = load('app/api/tuneup-groups/route.ts');
  const request = (path, body) => new Request(`https://test.invalid/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'content-type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
  const get = () => automation.GET(request('tuneup-automation'));
  return {
    ...f, user(value) { user = value; }, get,
    getDue: () => due.GET(request('tuneup-due')),
    post: body => automation.POST(request('tuneup-automation', body)),
    create: body => workOrders.POST(request('tuneup-work-orders', body)),
    saveRule: body => groups.POST(request('tuneup-groups', body)),
    async approval() {
      const data = await (await get()).json();
      return {action: 'approve', equipmentId: 1, ruleId: 1, confirm: true, signature: data.rows[0].signature};
    },
  };
}

test('tune-up APIs restrict management data and mutations to managers and administrators', async t => {
  const f = setup(t);
  for (const user of [null, {id: 7, role: 'mechanic'}, {id: 7, role: 'viewer'}, {id: 7, role: 'dispatch'}]) {
    f.user(user);
    assert.equal((await f.get()).status, 403);
    assert.equal((await f.getDue()).status, 403);
    assert.equal((await f.post({action: 'disable'})).status, 403);
    assert.equal((await f.create({equipmentId: 1, ruleId: 1, confirm: true})).status, 403);
  }
  assert.equal(f.count('repairs'), 0); assert.equal(f.count('tuneup_automation_events'), 0);
});

test('automation API returns server signatures, current switch state, role capabilities, and uncached audit events', async t => {
  const f = setup(t);
  let response = await f.get(); assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  let data = await response.json();
  assert.equal(data.enabled, false); assert.equal(data.canEnable, false);
  assert.equal(data.rows[0].signature, f.scheduleSignature((await f.rows())[0]));
  assert.equal(data.events.length, 0);
  f.user({id: 1, role: 'admin'}); data = await (await f.get()).json();
  assert.equal(data.canEnable, true);
  assert.equal((await (await f.getDue()).json()).automaticRepairs, false);
});

test('approving a schedule requires confirmation and its exact current signature and does not turn automation on', async t => {
  const f = setup(t); const approval = await f.approval();
  assert.equal((await f.post({...approval, confirm: false})).status, 400);
  assert.equal((await f.post({...approval, signature: 'stale'})).status, 400);
  assert.equal(f.count('tuneup_automation_approvals'), 0);
  assert.equal((await f.post(approval)).status, 200);
  const data = await (await f.get()).json();
  assert.equal(data.rows[0].approved, true); assert.equal(data.enabled, false);
  assert.equal(data.events[0].action, 'approve'); assert.equal(data.events[0].actor, 'Test user');
  assert.equal(f.count('repairs'), 0);
  assert.equal((await f.post({action: 'revoke', equipmentId: 1, ruleId: 1})).status, 200);
  assert.equal(f.count('tuneup_automation_approvals'), 0);
  assert.equal((await (await f.get()).json()).events[0].action, 'revoke');
});

test('administrator activation requires verified schedules and confirmation; managers can disable it immediately', async t => {
  const f = setup(t); f.user({id: 1, role: 'admin'});
  assert.equal((await f.post({action: 'enable', confirm: true})).status, 400);
  assert.equal((await f.post(await f.approval())).status, 200);
  f.user({id: 1, role: 'manager'});
  assert.equal((await f.post({action: 'enable', confirm: true})).status, 403);
  f.user({id: 1, role: 'admin'});
  assert.equal((await f.post({action: 'enable', confirm: false})).status, 400);
  assert.equal((await f.post({action: 'enable', confirm: true})).status, 200);
  assert.equal((await (await f.getDue()).json()).automaticRepairs, true);
  assert.equal((await (await f.get()).json()).enabled, true);
  assert.equal(f.count('repairs'), 0, 'activation itself does not run a generation pass');
  f.user({id: 1, role: 'manager'});
  assert.equal((await f.post({action: 'disable'})).status, 200);
  assert.equal((await (await f.getDue()).json()).automaticRepairs, false);
  assert.equal((await (await f.get()).json()).events[0].action, 'disable');
});

test('edited intervals and missing baselines cannot be approved or used to activate automation', async t => {
  const f = setup(t); const approval = await f.approval();
  f.sqlite.exec('UPDATE tuneup_component_rules SET mileage_interval=12000 WHERE id=1');
  assert.equal((await f.post(approval)).status, 400);
  const current = await f.approval(); assert.equal((await f.post(current)).status, 200);
  f.sqlite.exec('DELETE FROM tuneup_import_history');
  assert.equal((await f.post(current)).status, 400);
  f.user({id: 1, role: 'admin'});
  assert.equal((await f.post({action: 'enable', confirm: true})).status, 400);
  assert.equal((await (await f.get()).json()).enabled, false);
});

test('manual work-order API confirms creation and returns the same linked job on retry', async t => {
  const f = setup(t); const body = {equipmentId: 1, ruleId: 1, confirm: true};
  assert.equal((await f.create({...body, confirm: false})).status, 400);
  let response = await f.create(body); assert.equal(response.status, 200);
  const first = await response.json(); assert.match(first.repairId, /^repair-\d+$/);
  response = await f.create(body); assert.equal(response.status, 200);
  assert.equal((await response.json()).repairId, first.repairId);
  assert.equal(f.count('repairs'), 1); assert.equal(f.count('tuneup_repair_cycles'), 1);
  assert.equal(f.sqlite.prepare('SELECT assignment_at FROM tuneup_repair_cycles').get().assignment_at, '2026-01-01');
});

test('group interval rules reject unsafe numbers and warnings beyond their intervals before saving', async t => {
  const f = setup(t);
  const rule = {action: 'rule', groupId: 1, name: 'Valve adjustment', miles: '10000', days: '30', warningMiles: '1000', warningDays: '5'};
  for (const invalid of [
    {miles: '100000001'}, {days: '36501'}, {warningMiles: '10001'},
    {warningDays: '31'}, {miles: '1.5'}, {miles: '', days: ''},
  ]) assert.equal((await f.saveRule({...rule, ...invalid})).status, 400);
  assert.equal(f.sqlite.prepare('SELECT mileage_interval FROM tuneup_component_rules WHERE id=1').get().mileage_interval, 10000);
  assert.equal(f.sqlite.prepare('SELECT time_interval_days FROM tuneup_component_rules WHERE id=1').get().time_interval_days, null);
  assert.equal((await f.saveRule(rule)).status, 200);
  assert.equal(f.sqlite.prepare('SELECT time_interval_days FROM tuneup_component_rules WHERE id=1').get().time_interval_days, 30);
});
