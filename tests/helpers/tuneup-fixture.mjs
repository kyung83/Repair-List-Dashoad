import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import vm from 'node:vm';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const clock = Date.parse('2026-12-03T17:00:00Z');
class TestDate extends Date {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}

// Compile the production module and its local imports. No tune-up behavior is mocked.
export function productionModules(overrides = {}) {
  const modules = new Map();
  function load(path) {
    const absolute = resolve(root, path);
    if (modules.has(absolute)) return modules.get(absolute);
    const compiled = ts.transpileModule(readFileSync(absolute, 'utf8'), {
      fileName: absolute.replace(/\.mjs$/, '.ts'), reportDiagnostics: true,
      compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
    });
    assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length || 0, 0, path);
    const module = {exports: {}};
    modules.set(absolute, module.exports);
    const context = {
      module, exports: module.exports, Error, TypeError, RangeError, Date: TestDate, Intl,
      JSON, Map, Set, Number, Object, Array, URL, URLSearchParams, Request, Response, TextEncoder, TextDecoder,
      crypto: globalThis.crypto, console,
      require(name) {
        if (Object.hasOwn(overrides, name)) return overrides[name];
        let dependency = name.startsWith('@/') ? resolve(root, name.slice(2)) : resolve(dirname(absolute), name);
        if (!existsSync(dependency)) dependency += '.ts';
        assert.ok(dependency.startsWith(root), `Unexpected import ${name}`);
        return load(dependency);
      },
    };
    vm.runInNewContext(compiled.outputText, context, {filename: path});
    modules.set(absolute, module.exports);
    return module.exports;
  }
  return load;
}

export function fixture({through = Infinity} = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE app_users(id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT 'manager', active INTEGER NOT NULL DEFAULT 1, display_name TEXT DEFAULT 'Test user');
    INSERT INTO app_users(id,role) VALUES(1,'admin'),(7,'mechanic');
    CREATE TABLE equipment(id INTEGER PRIMARY KEY, unit TEXT NOT NULL, engine TEXT, current_mileage INTEGER, active INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT, merged_into_equipment_id INTEGER, equipment_type TEXT NOT NULL DEFAULT 'truck');
    CREATE TABLE repairs(id INTEGER PRIMARY KEY AUTOINCREMENT,equipment_id INTEGER NOT NULL REFERENCES equipment(id),title TEXT NOT NULL,
      description TEXT,status TEXT NOT NULL,priority TEXT,source TEXT,maintenance_source_id TEXT,technician_id INTEGER,opened_at TEXT,updated_at TEXT);
    CREATE TABLE repair_labor_timers(repair_id INTEGER NOT NULL REFERENCES repairs(id),user_id INTEGER NOT NULL);
  `);
  const appliedMigrations = new Set();
  // Wrangler applies each D1 migration in a transaction, including deferred FK checks.
  const applyMigration = name => {
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(readFileSync(resolve(root, 'migrations', name), 'utf8'));
      sqlite.exec('COMMIT');
      appliedMigrations.add(name);
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  };
  // Apply the checked-in tune-up schema in production order, including later integrity migrations.
  const migrations = readdirSync(resolve(root, 'migrations'))
    .filter(name => /^\d+_/.test(name) && /tuneup/.test(name) && Number(name.split('_')[0]) <= through)
    .sort();
  for (const file of migrations) applyMigration(file);

  let beforeBatch, afterRead, failBatchAt = -1;
  const queries = [];
  function execute(sql, binds, mode, column) {
    queries.push({sql, binds, mode});
    const stmt = sqlite.prepare(sql);
    if (mode === 'first' || mode === 'all') {
      const result = mode === 'first' ? stmt.get(...binds) || null : {results: stmt.all(...binds), success: true};
      const hook = afterRead;
      if (hook && hook(sql, binds, result) !== false) afterRead = undefined;
      return column && result ? result[column] : result;
    }
    if (stmt.columns().length) {
      const results = stmt.all(...binds);
      return {results, success: true, meta: {changes: sqlite.prepare('SELECT changes() AS n').get().n}};
    }
    const result = stmt.run(...binds);
    return {results: [], success: true, meta: {changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid)}};
  }
  const db = {
    prepare(sql) {
      let binds = [];
      return {
        bind(...values) { binds = values; return this; },
        async first(column) { return execute(sql, binds, 'first', column); },
        async all() { return execute(sql, binds, 'all'); },
        async run() { return execute(sql, binds, 'run'); },
        runSync() { return execute(sql, binds, 'run'); },
      };
    },
    async batch(statements) {
      const hook = beforeBatch; beforeBatch = undefined; hook?.();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((stmt, index) => {
          const result = stmt.runSync();
          if (index === failBatchAt) throw new Error('Injected database failure');
          return result;
        });
        sqlite.exec('COMMIT'); return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  const load = productionModules();
  const due = load('lib/tuneup-due-data.ts');
  const create = load('lib/tuneup-create-work-order.ts');
  const automation = load('lib/tuneup-automation.ts');
  const completion = load('lib/tuneup-completion.ts');
  const addTruck = (id, mileage = 120000, values = {}) => {
    sqlite.prepare('INSERT INTO equipment(id,unit,current_mileage,active,archived_at,merged_into_equipment_id,equipment_type) VALUES(?,?,?,?,?,?,?)')
      .run(id, values.unit || `T${String(id).padStart(3,'0')}`, mileage, values.active ?? 1, values.archivedAt ?? null, values.mergedInto ?? null, values.type || 'truck');
    sqlite.prepare("INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(?,'engine',1,'2026-01-01')").run(id);
    return id;
  };
  const history = (equipmentId, values = {}) => {
    sqlite.prepare('INSERT INTO tuneup_import_history(source_key,source_unit,equipment_id,source_row,item_name,service_date,mileage,raw_json,review_status) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(values.key || crypto.randomUUID(), 'test', equipmentId, 1, values.item || 'Valve adjustment', values.date === undefined ? '2026-11-01' : values.date,
        values.mileage === undefined ? 100000 : values.mileage, '{}', values.status || 'matched');
  };
  const approve = async (equipmentId, ruleId = 1) => {
    const row = (await due.loadTuneupDue(db)).find(r => r.equipment_id === equipmentId && r.rule_id === ruleId);
    assert.ok(row, `Missing schedule ${equipmentId}/${ruleId}`);
    sqlite.prepare('INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by) VALUES(?,?,?,1) ON CONFLICT(equipment_id,rule_id) DO UPDATE SET signature=excluded.signature,approved_by=excluded.approved_by')
      .run(equipmentId, ruleId, automation.scheduleSignature(row));
    return row;
  };
  sqlite.exec(`INSERT INTO tuneup_component_groups(id,kind,name) VALUES(1,'engine','X15'),(2,'transmission','Allison');
    INSERT INTO tuneup_component_rules(id,group_id,item_name,mileage_interval,time_interval_days,warning_miles,warning_days)
      VALUES(1,1,'Valve adjustment',10000,NULL,1000,0),(2,2,'Transmission fluid',20000,NULL,1000,0);`);
  return {
    sqlite, db, queries, ...due, ...create, ...automation, ...completion,
    addTruck, history, approve,
    rows: () => due.loadTuneupDue(db),
    preview: () => automation.previewTuneupAutomation(db),
    run: () => automation.runTuneupAutomation(db),
    enable() { sqlite.exec('UPDATE tuneup_automation_settings SET enabled=1,updated_by=1'); },
    beforeBatch(hook) { beforeBatch = hook; },
    afterRead(hook) { afterRead = hook; },
    failBatch(index = 0) { failBatchAt = index; },
    count(table) { assert.match(table, /^[a-z_]+$/); return sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n; },
    close() { sqlite.close(); },
    migrate: applyMigration,
    advanceToLatest() {
      const files = readdirSync(resolve(root, 'migrations')).filter(name => /^\d+_/.test(name) && /tuneup/.test(name)).sort();
      for (const file of files) if (!appliedMigrations.has(file)) applyMigration(file);
    },
  };
}
