#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
wrangler="${project_root}/node_modules/.bin/wrangler"
[[ -x "$wrangler" ]] || {
  echo "Wrangler is unavailable. Run npm ci before the tune-up battery D1 test." >&2
  exit 69
}

tuneup_test_dir="$(mktemp -d)"
trap 'rm -rf "$tuneup_test_dir"' EXIT
config="$tuneup_test_dir/wrangler.toml"
persist="$tuneup_test_dir/d1-state"
migrations="$tuneup_test_dir/migrations"
prelude="$tuneup_test_dir/prelude.sql"
verify="$tuneup_test_dir/verify.sql"
mkdir -p "$migrations"
cp "$project_root/migrations/0187_tuneup_battery_components.sql" "$migrations/"
cp "$project_root/migrations/0188_tuneup_fluid_components.sql" "$migrations/"
cp "$project_root/migrations/0189_tuneup_self_service.sql" "$migrations/"

# A fake database identifier and --local on every command keep this gate isolated.
cat > "$config" <<CONFIG
name = "tuneup-battery-d1-test"
compatibility_date = "2026-08-06"

[[d1_databases]]
binding = "DB"
database_name = "tuneup-battery-d1-test"
database_id = "00000000-0000-0000-0000-000000000000"
migrations_dir = "$migrations"
CONFIG

cat > "$prelude" <<'SQL'
CREATE TABLE app_users(id INTEGER PRIMARY KEY,role TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
INSERT INTO app_users VALUES(1,'admin',1),(7,'mechanic',1);
CREATE TABLE equipment(id INTEGER PRIMARY KEY,unit TEXT NOT NULL,current_mileage INTEGER,active INTEGER NOT NULL DEFAULT 1,
 archived_at TEXT,merged_into_equipment_id INTEGER,equipment_type TEXT NOT NULL DEFAULT 'truck');
CREATE TABLE repairs(id INTEGER PRIMARY KEY AUTOINCREMENT,equipment_id INTEGER NOT NULL REFERENCES equipment(id),title TEXT NOT NULL,
 description TEXT,status TEXT NOT NULL,priority TEXT,source TEXT,maintenance_source_id TEXT,opened_at TEXT,updated_at TEXT);
CREATE TABLE repair_labor_timers(repair_id INTEGER NOT NULL REFERENCES repairs(id),user_id INTEGER NOT NULL);
SQL

for file in \
  0179_component_tuneup_groups.sql \
  0180_tuneup_history_import.sql \
  0181_tuneup_linked_repairs.sql \
  0182_tuneup_completion.sql \
  0183_tuneup_unit_overrides.sql \
  0184_tuneup_component_replacements.sql \
  0185_tuneup_automation.sql \
  0186_tuneup_assignment_integrity.sql; do
  cat "$project_root/migrations/$file" >> "$prelude"
  printf '\n' >> "$prelude"
done

cat >> "$prelude" <<'SQL'
INSERT INTO equipment(id,unit,current_mileage) VALUES(1,'SC100',150000),(2,'SC200',160000),(3,'DC300',170000),
 (4,'SC400',180000),(5,'DC500',190000);
INSERT INTO tuneup_component_groups(id,kind,name) VALUES
 (10,'general','Starting Batteries'),(20,'general','AGM Batteries'),
 (30,'heater','Espar'),(40,'air_dryer','Bendix AD-IS'),(50,'general','Fifth Wheel'),
 (60,'general','Differential Fluid'),(70,'general','Power Steering');
-- Preserve the AUTOINCREMENT high-water mark even when the highest row was deleted.
INSERT INTO tuneup_component_groups(id,kind,name) VALUES(999,'general','Removed test group');
DELETE FROM tuneup_component_groups WHERE id=999;
INSERT INTO tuneup_component_rules(id,group_id,item_name,time_interval_days,mileage_interval,warning_days,warning_miles) VALUES
 (101,10,'Batteries',365,NULL,30,0),(201,20,'AGM Batteries',180,NULL,14,0),
 (301,30,'Espar rebuild',730,NULL,30,0),(401,40,'Air dryer',365,NULL,30,0),
 (501,50,'Fifth-wheel cleaning',NULL,10000,0,1000),
 (601,60,'Differential Fluid',365,NULL,30,0),(701,70,'Power Steering',365,NULL,30,0);
INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES
 (1,'general',10,'2026-01-01'),(2,'general',20,'2026-01-02'),(3,'general',10,'2026-01-03'),
 (1,'heater',30,'2026-01-01'),(1,'air_dryer',40,'2026-01-01'),
 (2,'heater',30,'2026-01-02'),(2,'air_dryer',40,'2026-01-02'),
 (3,'heater',30,'2026-01-03'),(3,'air_dryer',40,'2026-01-03'),
 (4,'general',60,'2026-02-01'),(5,'general',70,'2026-02-02');
INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at)
 VALUES(1,'general',NULL,10,1,'2026-01-01'),(3,'general',NULL,10,1,'2026-01-03'),
       (4,'general',NULL,60,1,'2026-02-01'),(5,'general',NULL,70,1,'2026-02-02');
INSERT INTO tuneup_component_replacements(id,equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,notes,recorded_by,recorded_at)
 VALUES(601,2,'general',20,20,'2026-01-02','2026-05-01T12:00:00.000Z#agm','2026-05-01',140000,'Verified AGM replacement',1,'2026-05-01'),
       (602,4,'general',60,60,'2026-02-01','2026-05-10T12:00:00.000Z#diff','2026-05-10',160000,'Verified differential replacement',1,'2026-05-10');
INSERT INTO tuneup_replacement_baselines VALUES(601,201),(602,601);
INSERT INTO repairs(id,equipment_id,title,status,source,maintenance_source_id)
 VALUES(1001,1,'Batteries','New','tuneup','test-starting'),(1002,2,'AGM Batteries','New','tuneup','test-agm'),
       (1004,4,'Differential Fluid','New','tuneup','test-differential'),(1005,5,'Power Steering','New','tuneup','test-steering');
INSERT INTO tuneup_repair_cycles(id,equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at,created_at)
 VALUES(701,1,101,'["2026-01-01","2025-06-01",100000,null,null]',1001,1,'2026-01-01','2026-06-01'),
       (702,2,201,'["2026-05-01T12:00:00.000Z#agm","2026-05-01",140000,null,601]',1002,1,'2026-05-01T12:00:00.000Z#agm','2026-11-01'),
       (704,4,601,'["2026-05-10T12:00:00.000Z#diff","2026-05-10",160000,null,602]',1004,1,'2026-05-10T12:00:00.000Z#diff','2026-11-01'),
       (705,5,701,'["2026-02-02","2025-06-01",140000,null,null]',1005,1,'2026-02-02','2026-06-01');
INSERT INTO tuneup_completion_intents VALUES(1001,1,101,'2026-01-01','2026-06-01',140000,7),
 (1005,5,701,'2026-02-02','2026-06-01',175000,7);
UPDATE repairs SET status='Completed' WHERE id IN(1001,1005);
INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,time_interval_days,warning_days,reason,updated_by,updated_at)
 VALUES(1,101,'2026-01-01',400,30,'Documented truck override',1,'2026-07-01'),
       (5,701,'2026-02-02',400,30,'Documented steering override',1,'2026-07-01');
INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by,approved_at)
 VALUES(1,101,'["2026-01-01",null,400,0,30,"Documented truck override","Batteries","Starting Batteries"]',1,'2026-07-01');
INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by,approved_at)
 VALUES(5,701,'["2026-02-02",null,400,0,30,"Documented steering override","Power Steering","Power Steering"]',1,'2026-07-01');
INSERT INTO tuneup_import_history(source_key,source_unit,equipment_id,source_row,item_name,service_date,mileage,raw_json,review_status)
 VALUES('starting-import','SC100',1,1,'Batteries','2025-06-01',100000,'{}','matched'),
       ('agm-import','SC200',2,2,'AGM Batteries','2025-05-01',110000,'{}','matched'),
       ('differential-import','SC400',4,3,'Differential Fluid','2025-05-01',130000,'{}','matched'),
       ('steering-import','DC500',5,4,'Power Steering','2025-06-01',140000,'{}','matched');
SQL

# Compare all unchanged columns and references before exercising the expanded kinds.
node --input-type=module - "$prelude" "$verify" <<'NODE'
import {appendFileSync,writeFileSync} from 'node:fs';
const tables={
 equipment:'*', repairs:'*', tuneup_component_groups:'id,name,active',
 equipment_tuneup_components:'equipment_id,group_id,assigned_at',
 tuneup_component_rules:'id,group_id,item_name,mileage_interval,time_interval_days,warning_miles,warning_days',
 tuneup_component_assignment_history:'id,equipment_id,old_group_id,new_group_id,changed_by,changed_at',
 tuneup_component_replacements:'id,equipment_id,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,serial_number,notes,recorded_by,recorded_at',
 tuneup_replacement_baselines:'*',tuneup_repair_cycles:'*',tuneup_service_completions:'*',
 tuneup_unit_overrides:'*',tuneup_automation_settings:'*',tuneup_automation_approvals:'*',tuneup_import_history:'*'
};
let checks='CREATE TABLE battery_d1_assertions(name TEXT PRIMARY KEY,ok INTEGER NOT NULL CHECK(ok=1));\n';
for(const [table,columns] of Object.entries(tables)){
 appendFileSync(process.argv[2],`CREATE TABLE before_${table} AS SELECT ${columns} FROM ${table};\n`);
 checks+=`INSERT INTO battery_d1_assertions VALUES('${table} preserved',NOT EXISTS(SELECT ${columns} FROM ${table} EXCEPT SELECT * FROM before_${table}) AND NOT EXISTS(SELECT * FROM before_${table} EXCEPT SELECT ${columns} FROM ${table}));\n`;
}
writeFileSync(process.argv[3],checks);
NODE

cat >> "$verify" <<'SQL'
INSERT INTO battery_d1_assertions VALUES('foreign keys valid',NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check));
INSERT INTO battery_d1_assertions VALUES('all three migrations committed',
 (SELECT COUNT(*) FROM d1_migrations WHERE name IN('0187_tuneup_battery_components.sql','0188_tuneup_fluid_components.sql','0189_tuneup_self_service.sql'))=3);
INSERT INTO battery_d1_assertions VALUES('existing kind catalog labels retained',
 (SELECT COUNT(*) FROM tuneup_component_types)=9
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='engine' AND label='Engine' AND sort_order=10 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='transmission' AND label='Transmission' AND sort_order=20 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='air_dryer' AND label='Air dryer' AND sort_order=30 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='heater' AND label='Auxiliary heater' AND sort_order=40 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='starting_batteries' AND label='Starting batteries' AND sort_order=50 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='agm_batteries' AND label='AGM batteries' AND sort_order=60 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='power_steering' AND label='Power steering' AND sort_order=70 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='differential' AND label='Differential fluid' AND sort_order=80 AND active=1)
 AND EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind='general' AND label='General maintenance' AND sort_order=90 AND active=1));
INSERT INTO battery_d1_assertions VALUES('existing rule versions initialized',
 NOT EXISTS(SELECT 1 FROM tuneup_component_rules WHERE version<>'1'));
INSERT INTO battery_d1_assertions VALUES('no fabricated configuration or baseline history',
 NOT EXISTS(SELECT 1 FROM tuneup_configuration_requests)
 AND NOT EXISTS(SELECT 1 FROM tuneup_configuration_events)
 AND NOT EXISTS(SELECT 1 FROM tuneup_verified_baselines));
INSERT INTO battery_d1_assertions VALUES('group kinds reclassified',
 (SELECT kind FROM tuneup_component_groups WHERE id=10)='starting_batteries'
 AND (SELECT kind FROM tuneup_component_groups WHERE id=20)='agm_batteries'
 AND (SELECT kind FROM tuneup_component_groups WHERE id=30)='heater'
 AND (SELECT kind FROM tuneup_component_groups WHERE id=40)='air_dryer'
 AND (SELECT kind FROM tuneup_component_groups WHERE id=50)='general'
 AND (SELECT kind FROM tuneup_component_groups WHERE id=60)='differential'
 AND (SELECT kind FROM tuneup_component_groups WHERE id=70)='power_steering');
INSERT INTO battery_d1_assertions VALUES('assignment kinds match groups',NOT EXISTS(
 SELECT 1 FROM equipment_tuneup_components a JOIN tuneup_component_groups g ON g.id=a.group_id WHERE a.kind<>g.kind));
INSERT INTO battery_d1_assertions VALUES('historical replacement kind preserved',
 (SELECT kind FROM tuneup_component_replacements WHERE id=601)='agm_batteries'
 AND (SELECT kind FROM tuneup_component_replacements WHERE id=602)='differential'
 AND NOT EXISTS(SELECT 1 FROM tuneup_component_assignment_history h JOIN tuneup_component_groups g ON g.id=h.new_group_id WHERE h.kind<>g.kind));
INSERT INTO battery_d1_assertions VALUES('integrity triggers retained',
 (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN('tuneup_cycle_requires_assignment','tuneup_assignment_requires_resolved_work','tuneup_record_completed_service','tuneup_apply_physical_replacement'))=4);
INSERT INTO battery_d1_assertions VALUES('group sequence retained',(SELECT seq FROM sqlite_sequence WHERE name='tuneup_component_groups')=999);

-- Sleeper trucks can hold both battery systems without replacing another slot.
INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at)
 VALUES(1,'agm_batteries',20,'2026-12-01#new-agm'),(2,'starting_batteries',10,'2026-12-01#new-starting'),
       (1,'general',50,'2026-12-01#fifth-wheel');
-- Both fluid systems can be added to every truck, retaining legacy assignments.
INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at)
 SELECT e.id,'differential',60,'2026-12-01#new-differential' FROM equipment e
 WHERE NOT EXISTS(SELECT 1 FROM equipment_tuneup_components a WHERE a.equipment_id=e.id AND a.kind='differential');
INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at)
 SELECT e.id,'power_steering',70,'2026-12-01#new-steering' FROM equipment e
 WHERE NOT EXISTS(SELECT 1 FROM equipment_tuneup_components a WHERE a.equipment_id=e.id AND a.kind='power_steering');
INSERT INTO battery_d1_assertions VALUES('all trucks have both fluid systems',
 (SELECT COUNT(*) FROM equipment_tuneup_components WHERE kind IN('differential','power_steering'))=2*(SELECT COUNT(*) FROM equipment));
INSERT INTO battery_d1_assertions VALUES('all six components coexist',
 (SELECT COUNT(*) FROM equipment_tuneup_components WHERE equipment_id=1
  AND kind IN('starting_batteries','agm_batteries','heater','air_dryer','differential','power_steering'))=6);
INSERT INTO battery_d1_assertions VALUES('adding components preserves existing assignments',NOT EXISTS(
 SELECT * FROM before_equipment_tuneup_components EXCEPT SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components));
INSERT INTO battery_d1_assertions VALUES('sleepers have both battery kinds',
 (SELECT COUNT(*) FROM equipment_tuneup_components WHERE equipment_id IN(1,2) AND kind IN('starting_batteries','agm_batteries'))=4);
INSERT INTO battery_d1_assertions VALUES('daycab stays starting only',
 (SELECT COUNT(*) FROM equipment_tuneup_components WHERE equipment_id=3 AND kind='starting_batteries')=1
 AND NOT EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=3 AND kind='agm_batteries'));
INSERT INTO battery_d1_assertions VALUES('heater and dryer assignments unchanged',NOT EXISTS(
 SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components WHERE kind IN('heater','air_dryer')
 EXCEPT SELECT * FROM before_equipment_tuneup_components WHERE group_id IN(30,40)));

-- Recreated cycle and completion triggers must work for the new AGM slot.
INSERT INTO repairs(id,equipment_id,title,status,source,maintenance_source_id)
 VALUES(1003,1,'AGM Batteries','New','tuneup','test-new-agm');
INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at)
 VALUES(1,201,'["2026-12-01#new-agm","2026-01-01",100000,null,null]',1003,1,'2026-12-01#new-agm');
INSERT INTO tuneup_completion_intents VALUES(1003,1,201,'2026-12-01#new-agm','2026-12-02',150000,7);
UPDATE repairs SET status='Completed' WHERE id=1003;
INSERT INTO battery_d1_assertions VALUES('AGM completion isolated',
 EXISTS(SELECT 1 FROM tuneup_service_completions WHERE repair_id=1003 AND rule_id=201 AND assignment_at='2026-12-01#new-agm')
 AND EXISTS(SELECT 1 FROM tuneup_service_completions WHERE repair_id=1001 AND rule_id=101 AND service_date='2026-06-01' AND mileage=140000));
INSERT INTO tuneup_component_replacements(equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,notes,recorded_by)
 VALUES(1,'agm_batteries',20,20,'2026-12-01#new-agm','2026-12-03#new-agm','2026-12-03',150000,'AGM replacement test',1);
INSERT INTO battery_d1_assertions VALUES('AGM replacement isolated',
 EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='agm_batteries' AND assigned_at='2026-12-03#new-agm')
 AND EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='starting_batteries' AND assigned_at='2026-01-01')
 AND EXISTS(SELECT 1 FROM tuneup_component_assignment_history WHERE equipment_id=1 AND kind='agm_batteries' AND old_group_id=20 AND new_group_id=20));

-- A manager-created kind works without any further schema change. Variants of
-- the same component may use the same service name without crossing histories.
INSERT INTO tuneup_component_types(kind,label,sort_order,created_by,updated_by)
 VALUES('custom_coolant','Coolant',1000,1,1),('custom_brake_fluid','Brake fluid',1010,1,1);
INSERT INTO tuneup_component_groups(id,kind,name)
 VALUES(1000,'custom_coolant','Default'),(1001,'custom_coolant','Second model'),(1002,'custom_brake_fluid','Default');
INSERT INTO tuneup_component_rules(id,group_id,item_name,mileage_interval,time_interval_days,warning_miles,warning_days,version)
 VALUES(801,1000,'Coolant replacement',150000,730,10000,30,'coolant-v1'),
       (802,1001,'Coolant replacement',200000,730,10000,30,'coolant-variant-v1'),
       (803,1002,'Brake fluid flush',100000,730,10000,30,'brake-v1');
INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at)
 VALUES(1,'custom_coolant',1000,'2026-12-03#coolant'),(3,'custom_coolant',1001,'2026-12-03#coolant-variant'),
       (1,'custom_brake_fluid',1002,'2026-12-03#brake');
INSERT INTO battery_d1_assertions VALUES('dynamic services coexist with all existing components',
 (SELECT COUNT(*) FROM equipment_tuneup_components WHERE equipment_id=1
  AND kind IN('starting_batteries','agm_batteries','heater','air_dryer','differential','power_steering','custom_coolant','custom_brake_fluid'))=8
 AND NOT EXISTS(SELECT * FROM before_equipment_tuneup_components
   EXCEPT SELECT equipment_id,group_id,assigned_at FROM equipment_tuneup_components));
INSERT INTO battery_d1_assertions VALUES('same-kind service variants retained',
 (SELECT COUNT(*) FROM tuneup_component_rules r JOIN tuneup_component_groups g ON g.id=r.group_id
  WHERE g.kind='custom_coolant' AND r.item_name='Coolant replacement')=2);

INSERT INTO tuneup_configuration_requests(request_id,user_id,action,payload_hash,result_json,verified)
 VALUES('d1-baseline-request',1,'verify_baseline','test-hash','{"baselineId":901}',1);
INSERT INTO tuneup_verified_baselines(id,equipment_id,rule_id,assignment_at,service_date,mileage,notes,version,verified_by)
 VALUES(901,1,801,'2026-12-03#coolant','2026-12-01',150000,'Verified service receipt','baseline-v1',1),
       (902,3,802,'2026-12-03#coolant-variant',NULL,140000,'Mileage-only receipt','baseline-variant-v1',1),
       (903,1,803,'2026-12-03#brake','2026-12-01',NULL,'Date-only receipt','baseline-brake-v1',1);
UPDATE tuneup_verified_baselines SET notes='Verified and reviewed service receipt',version='baseline-v2' WHERE id=901;
INSERT INTO tuneup_configuration_events(user_id,action,details,request_id)
 VALUES(1,'verify_baseline','{"equipmentId":1,"ruleId":801,"baselineId":901,"version":"baseline-v2"}','d1-baseline-request');
INSERT INTO battery_d1_assertions VALUES('verified baseline and audit preserve assignment identity',
 EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE id=901 AND equipment_id=1 AND rule_id=801
  AND assignment_at='2026-12-03#coolant' AND version='baseline-v2' AND mileage=150000)
 AND EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='custom_coolant' AND assigned_at='2026-12-03#coolant')
 AND (SELECT COUNT(*) FROM tuneup_configuration_events WHERE request_id='d1-baseline-request')=1
 AND (SELECT COUNT(*) FROM tuneup_verified_baselines)=3);

INSERT INTO repairs(id,equipment_id,title,status,source,maintenance_source_id)
 VALUES(1006,1,'Coolant replacement','New','tuneup','test-dynamic-coolant');
INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,repair_id,created_by,assignment_at)
 VALUES(1,801,'["2026-12-03#coolant","2026-12-01",150000,null,null,"baseline-v2"]',1006,1,'2026-12-03#coolant');
INSERT INTO battery_d1_assertions VALUES('final foreign keys valid',NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check));
SQL

echo "Preparing populated legacy tune-up tables in isolated local Cloudflare D1..."
"$wrangler" d1 execute tuneup-battery-d1-test --local --persist-to "$persist" --config "$config" --file "$prelude"
echo "Applying battery, fluid, and self-service migrations through Wrangler's local migration path..."
"$wrangler" d1 migrations apply tuneup-battery-d1-test --local --persist-to "$persist" --config "$config"
"$wrangler" d1 execute tuneup-battery-d1-test --local --persist-to "$persist" --config "$config" --file "$verify"

# Negative checks also prove recreated triggers execute, rather than merely exist.
expect_rejection() {
  local statement="$1" expected="$2" output="$tuneup_test_dir/rejected.log"
  if "$wrangler" d1 execute tuneup-battery-d1-test --local --persist-to "$persist" --config "$config" --command "$statement" > "$output" 2>&1; then
    cat "$output"
    echo "Expected the tune-up integrity guard to reject: $statement" >&2
    exit 1
  fi
  case "$(cat "$output")" in
    *"$expected"*) ;;
    *) cat "$output"; echo "The command failed for an unexpected reason." >&2; exit 1 ;;
  esac
}
expect_rejection "UPDATE equipment_tuneup_components SET assigned_at='invalid' WHERE equipment_id=2 AND kind='agm_batteries';" "outstanding linked"
expect_rejection "UPDATE repairs SET status='Completed' WHERE id=1002;" "verified service date"
expect_rejection "INSERT INTO tuneup_component_groups(kind,name) VALUES('unknown_kind','Invalid');" "FOREIGN KEY constraint failed"
expect_rejection "INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(5,'unknown_kind',1000,'invalid');" "FOREIGN KEY constraint failed"
expect_rejection "INSERT INTO tuneup_component_rules(group_id,item_name,time_interval_days) VALUES(1002,' coolant REPLACEMENT ',365);" "already belongs to another component type"
expect_rejection "UPDATE tuneup_component_rules SET item_name=' coolant REPLACEMENT ' WHERE id=803;" "already belongs to another component type"
expect_rejection "INSERT INTO tuneup_configuration_requests(request_id,user_id,action,payload_hash,result_json,verified) VALUES('invalid-request',1,'verify_baseline','hash','{}',0);" "CHECK constraint failed"
expect_rejection "INSERT INTO tuneup_verified_baselines(equipment_id,rule_id,assignment_at,service_date,notes,version,verified_by) VALUES(1,803,'stale','2026-12-01','Invalid stale history','invalid',1);" "assignment changed"
expect_rejection "UPDATE tuneup_verified_baselines SET assignment_at='stale' WHERE id=902;" "assignment changed"
# The most recent AGM replacement did not select this rule as a reset. Its
# physical installation still bounds any later manually verified service.
expect_rejection "INSERT INTO tuneup_verified_baselines(equipment_id,rule_id,assignment_at,service_date,mileage,notes,version,verified_by) VALUES(1,201,'2026-12-03#new-agm','2026-12-02',150000,'History from before installation','invalid',1);" "cannot precede the recorded component installation"
expect_rejection "INSERT INTO tuneup_verified_baselines(equipment_id,rule_id,assignment_at,service_date,mileage,notes,version,verified_by) VALUES(1,201,'2026-12-03#new-agm','2026-12-03',149999,'History from before installation','invalid',1);" "cannot precede the recorded component installation"
expect_rejection "INSERT INTO tuneup_verified_baselines(equipment_id,rule_id,assignment_at,service_date,notes,version,verified_by) VALUES(2,201,'2026-05-01T12:00:00.000Z#agm','2026-12-01','Invalid history during open work','invalid',1);" "outstanding linked"
expect_rejection "UPDATE tuneup_verified_baselines SET mileage=160000 WHERE id=901;" "outstanding linked"
expect_rejection "INSERT INTO tuneup_verified_baselines(equipment_id,rule_id,assignment_at,notes,version,verified_by) VALUES(1,101,'2026-01-01','Missing service evidence','invalid',1);" "CHECK constraint failed"
cat > "$tuneup_test_dir/final.sql" <<'SQL'
INSERT INTO battery_d1_assertions VALUES('rejected changes rolled back',
 EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=2 AND kind='agm_batteries' AND assigned_at='2026-05-01T12:00:00.000Z#agm')
 AND EXISTS(SELECT 1 FROM repairs WHERE id=1002 AND status='New')
 AND NOT EXISTS(SELECT 1 FROM tuneup_component_groups WHERE kind='unknown_kind')
 AND NOT EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE kind='unknown_kind')
 AND EXISTS(SELECT 1 FROM tuneup_component_rules WHERE id=803 AND item_name='Brake fluid flush')
 AND NOT EXISTS(SELECT 1 FROM tuneup_configuration_requests WHERE request_id='invalid-request')
 AND (SELECT COUNT(*) FROM tuneup_verified_baselines)=3
 AND EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE id=901 AND mileage=150000 AND version='baseline-v2')
 AND EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE id=902 AND assignment_at='2026-12-03#coolant-variant')
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check));

-- Dynamic kinds inherit the same completion and physical replacement guards.
INSERT INTO tuneup_completion_intents VALUES(1006,1,801,'2026-12-03#coolant','2026-12-03',151000,7);
UPDATE repairs SET status='Completed' WHERE id=1006;
INSERT INTO battery_d1_assertions VALUES('dynamic service completion preserves prior evidence',
 EXISTS(SELECT 1 FROM tuneup_service_completions WHERE repair_id=1006 AND equipment_id=1 AND rule_id=801 AND mileage=151000)
 AND EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE id=901 AND mileage=150000)
 AND EXISTS(SELECT 1 FROM tuneup_service_completions WHERE repair_id=1001 AND rule_id=101 AND mileage=140000));
INSERT INTO tuneup_component_replacements(equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,notes,recorded_by)
 VALUES(1,'custom_coolant',1000,1000,'2026-12-03#coolant','2026-12-04#coolant-replaced','2026-12-04',152000,'Documented new component',1);
INSERT INTO battery_d1_assertions VALUES('old verified baseline remains scoped to previous assignment',
 EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='custom_coolant' AND assigned_at='2026-12-04#coolant-replaced')
 AND EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE id=901 AND assignment_at='2026-12-03#coolant')
 AND NOT EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE equipment_id=1 AND rule_id=801 AND assignment_at='2026-12-04#coolant-replaced')
 AND EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=1 AND kind='custom_brake_fluid' AND assigned_at='2026-12-03#brake')
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check));
SELECT COUNT(*) AS passed_checks FROM battery_d1_assertions;
SQL
"$wrangler" d1 execute tuneup-battery-d1-test --local --persist-to "$persist" --config "$config" \
  --file "$tuneup_test_dir/final.sql"

echo "Tune-up battery, fluid, and self-service Wrangler local migration test passed."
