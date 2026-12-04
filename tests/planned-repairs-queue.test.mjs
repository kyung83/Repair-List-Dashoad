import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {productionModules} from './helpers/tuneup-fixture.mjs';

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(`
    CREATE TABLE equipment(id INTEGER PRIMARY KEY,unit TEXT,equipment_type TEXT,location TEXT,driver TEXT,active INTEGER);
    CREATE TABLE repairs(id INTEGER PRIMARY KEY,equipment_id INTEGER,title TEXT,status TEXT,source TEXT);
    CREATE TABLE pm_next_repairs(id INTEGER PRIMARY KEY,equipment_id INTEGER,repair_id INTEGER,description TEXT,status TEXT,
      target_event_type TEXT,target_repair_id INTEGER,tagged_at TEXT);
    CREATE TABLE parts(id INTEGER PRIMARY KEY,part_number TEXT,description TEXT,quantity_on_hand REAL,active INTEGER);
    CREATE TABLE repair_planned_parts(id INTEGER PRIMARY KEY,repair_id INTEGER,part_id INTEGER,quantity REAL,used_quantity REAL,removed_at TEXT);
    INSERT INTO equipment VALUES
      (516,'516(SC)','truck','Clare','Driver One',1),
      (519,'519(SC)','trailer','Cadillac','',1),
      (575,'575(SC)','truck','Clare','private@example.test',1),
      (888,'Inactive','truck','Clare','',0),(889,'   ','truck','Clare','',1);
    INSERT INTO parts VALUES(1,'FILTER-1','Oil filter',10,1),(2,'GASKET-1','Gasket',6,1),(3,'OLD-1','Retired part',0,0);
    INSERT INTO repairs VALUES
      (101,516,'Waiting PM repair','Deferred to Next PM','maintenance-action'),
      (102,519,'Waiting Annual repair','Deferred to Next Annual','maintenance-action'),
      (103,575,'Legacy waiting repair','Deferred to Next PM','maintenance-action'),
      (900,516,'Roadside parent visit','Assigned','roadside-breakdown'),
      (901,519,'DVIR parent visit','Assigned','geotab-dvir'),
      (902,516,'Existing shop visit','In Progress','manual'),
      (201,516,'Attached roadside job','Assigned','roadside-breakdown'),
      (202,519,'Attached DVIR job','Assigned','geotab-dvir'),
      (203,516,'Existing shop job','In Progress','manual'),
      (204,516,'Attached without target','Assigned','manual'),
      (205,516,'Pending but already targeted','Assigned','maintenance-action'),
      (206,516,'Completed backing repair','Completed','maintenance-action'),
      (207,516,'Cancelled future work','Completed - Cancelled Future Work','maintenance-action'),
      (208,516,'Cancelled backing repair','cAnCeLlEd','maintenance-action'),
      (209,516,'Mixed-case completed repair','cOmPlEtEd','maintenance-action'),
      (210,516,'Cancelled queue entry','New','maintenance-action'),
      (211,516,'Completed queue entry','New','maintenance-action'),
      (213,516,'Wrong equipment link','Deferred to Next PM','maintenance-action'),
      (214,999,'Missing equipment','Deferred to Next PM','maintenance-action');
    INSERT INTO pm_next_repairs VALUES
      (1,516,101,'Waiting PM repair','pending','pm',NULL,'2026-12-01 10:00:00'),
      (2,519,102,'Waiting Annual repair','pending','annual',NULL,'2026-12-01 11:00:00'),
      (3,575,103,'Legacy waiting repair','pending',NULL,NULL,'2026-12-01 12:00:00'),
      (11,516,201,'Attached roadside job','attached','pm',900,'2026-12-01'),
      (12,519,202,'Attached DVIR job','attached','annual',901,'2026-12-01'),
      (13,516,203,'Existing shop job','attached','pm',902,'2026-12-01'),
      (14,516,204,'Attached without target','attached','pm',NULL,'2026-12-01'),
      (15,516,205,'Pending but already targeted','pending','pm',900,'2026-12-01'),
      (16,516,206,'Completed backing repair','pending','pm',NULL,'2026-12-01'),
      (17,516,207,'Cancelled future work','pending','pm',NULL,'2026-12-01'),
      (18,516,208,'Cancelled backing repair','pending','pm',NULL,'2026-12-01'),
      (19,516,209,'Mixed-case completed repair','pending','pm',NULL,'2026-12-01'),
      (20,516,210,'Cancelled queue entry','cancelled','pm',NULL,'2026-12-01'),
      (21,516,211,'Completed queue entry','completed','pm',NULL,'2026-12-01'),
      (22,516,9999,'Missing backing repair','pending','pm',NULL,'2026-12-01'),
      (23,519,213,'Wrong equipment link','pending','pm',NULL,'2026-12-01'),
      (24,999,214,'Missing equipment','pending','pm',NULL,'2026-12-01');
    INSERT INTO repair_planned_parts VALUES
      (1,101,1,2,0,NULL),(2,101,2,1,0.5,NULL),(3,101,3,1,0,'2026-12-02'),
      (4,102,2,4,1,NULL),(5,103,3,1,0,NULL);
    INSERT INTO repair_planned_parts(id,repair_id,part_id,quantity,used_quantity,removed_at)
      SELECT 1000+id,repair_id,1,9,0,NULL FROM pm_next_repairs WHERE id>=11;
  `);
  const queries = [];
  const db = {
    prepare(sql) {
      let binds = [];
      return {
        bind(...values) { binds = values; return this; },
        async all() {
          queries.push(sql);
          assert.match(sql.trim(), /^SELECT\b/i, 'GET must execute only SELECT statements');
          return {results: sqlite.prepare(sql).all(...binds), success: true};
        },
        async run() { throw new Error('Planned Repairs GET attempted a write'); },
      };
    },
  };
  let user = {id: 7, role: 'manager', displayName: 'Test Manager'};
  const load = productionModules({
    'cloudflare:workers': {env: {DB: db}},
    '@/lib/auth': {getSessionUser: async () => user},
  });
  const api = load('app/api/future-repairs/route.ts');
  const get = () => api.GET(new Request('https://test.invalid/api/future-repairs'));
  return {
    sqlite, queries, get,
    user(value) { user = value; },
    async data() {
      const response = await get(); assert.equal(response.status, 200);
      return response.json();
    },
    snapshot() {
      return JSON.stringify(['equipment','repairs','pm_next_repairs','parts','repair_planned_parts']
        .map(table => [table, sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all()]));
    },
  };
}

test('Planned Repairs lists waiting PM and Annual work with saved parts and original scheduling tags', async t => {
  const f = fixture(t); const data = await f.data();
  assert.deepEqual(data.futureRepairs.map(row => row.id), [1,2,3]);
  const [pm,annual,legacy] = data.futureRepairs;
  assert.equal(pm.repairId, 'repair-101'); assert.equal(pm.targetEventType, 'pm');
  assert.equal(annual.repairId, 'repair-102'); assert.equal(annual.targetEventType, 'annual');
  assert.equal(legacy.targetEventType, 'pm', 'older records keep the existing PM fallback');
  assert.ok(data.futureRepairs.every(row => row.queueStatus === 'pending' && row.targetRepairId === null));
  assert.deepEqual(pm.plannedParts, [
    {id:1,partId:1,partNumber:'FILTER-1',description:'Oil filter',quantity:2,usedQuantity:0},
    {id:2,partId:2,partNumber:'GASKET-1',description:'Gasket',quantity:1,usedQuantity:0.5},
  ]);
  assert.equal(annual.plannedParts.length, 1); assert.equal(annual.plannedParts[0].quantity, 4);
  assert.equal(annual.plannedParts[0].usedQuantity, 1);
  assert.equal(legacy.plannedParts[0].partNumber, 'OLD-1', 'saved historical planned parts remain visible');
  assert.deepEqual(data.parts.map(part => part.id).sort(), [1,2], 'new parts picker still contains active parts only');
});

test('attached roadside, DVIR, and existing shop work do not appear as waiting planned repairs', async t => {
  const f = fixture(t); const data = await f.data();
  for (const id of [11,12,13,14]) assert.equal(data.futureRepairs.some(row => row.id === id), false, `attached entry ${id}`);
  assert.equal(data.futureRepairs.flatMap(row => row.plannedParts).some(part => part.quantity === 9), false);
  f.sqlite.exec("DELETE FROM pm_next_repairs WHERE status='pending'");
  assert.equal((await f.data()).futureRepairs.length, 0, 'attached visit bundles alone produce an empty waiting queue');
});

test('completed, cancelled, already targeted, orphaned, and mismatched equipment records are excluded', async t => {
  const f = fixture(t); const data = await f.data();
  for (const id of [15,16,17,18,19,20,21,22,23,24]) {
    assert.equal(data.futureRepairs.some(row => row.id === id), false, `invalid waiting entry ${id}`);
  }
  assert.equal(data.futureRepairs.length, 3);
  f.sqlite.exec("UPDATE repairs SET status='Completed - Cancelled Future Work' WHERE id=101");
  assert.deepEqual((await f.data()).futureRepairs.map(row => row.id), [2,3], 'current repair status takes precedence over a stale pending queue flag');
});

test('reading Planned Repairs leaves queue, jobs, parts, inventory, and saved planning records unchanged', async t => {
  const f = fixture(t); const before = f.snapshot();
  f.sqlite.exec('PRAGMA query_only=ON');
  const first = await f.get(); assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const firstData = await first.json(), secondData = await f.data();
  assert.deepEqual(firstData, secondData);
  assert.equal(f.snapshot(), before);
  assert.ok(f.queries.length > 0); assert.ok(f.queries.every(sql => /^\s*SELECT\b/i.test(sql)));
});

test('Planned Repairs preserves manager and administrator access and existing equipment picker privacy', async t => {
  const f = fixture(t);
  for (const role of ['manager','admin']) {
    f.user({id:7,role,displayName:'Test User'});
    const data = await f.data();
    assert.equal(data.user.role, role); assert.equal(data.user.displayName, 'Test User');
    assert.deepEqual(data.equipment.map(row => row.id), [516,519,575]);
    assert.equal(data.equipment.find(row => row.id === 516).driver, 'Driver One');
    assert.equal(data.equipment.find(row => row.id === 575).driver, '');
  }
  for (const user of [null,{id:8,role:'mechanic'},{id:8,role:'viewer'},{id:8,role:'dispatch'}]) {
    f.user(user); const readsBefore = f.queries.length;
    const response = await f.get();
    assert.equal(response.status, 400, 'existing authorization response contract is preserved');
    const body = await response.json(); assert.ok(body.error); assert.equal(body.futureRepairs, undefined);
    assert.equal(f.queries.length, readsBefore, 'unauthorized requests do not query planning data');
  }
});
