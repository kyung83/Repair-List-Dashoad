import type {loadTuneupDue} from './tuneup-due-data';

export type TuneupRow = Awaited<ReturnType<typeof loadTuneupDue>>[number];
type SqlValue = string | number | null;
type Cycle = {
 id:number; equipment_id:number; rule_id:number; baseline_key:string;
 assignment_at:string|null; repair_id:number; status:string;
};
type OpenRepair = {id:number; equipment_id:number; title:string};
export type TuneupWorkCoverage = {cycles:Cycle[]; openRepairs:OpenRepair[]};
type Coverage = {repairId:string; reason:string; reusable:boolean};

export function tuneupCycleKeys(row:TuneupRow) {
 const generation=[row.assigned_at,row.baselineDate,row.baselineMileage,row.baselineRepairId,row.replacementBaselineId];
 if(row.baselineSource==='verified')generation.push(row.verifiedBaselineId,row.verifiedBaselineVersion);
 return {
  current:JSON.stringify(generation),
  assignedLegacy:JSON.stringify([row.assigned_at,row.baselineDate,row.baselineMileage]),
  legacy:JSON.stringify([row.baselineDate,row.baselineMileage])
 };
}

export async function loadTuneupWorkCoverage(db:D1Database):Promise<TuneupWorkCoverage> {
 const [cycles,openRepairs] = await Promise.all([
  db.prepare(`SELECT c.id,c.equipment_id,c.rule_id,c.baseline_key,c.assignment_at,c.repair_id,p.status
   FROM tuneup_repair_cycles c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
   ORDER BY c.id DESC`).all<Cycle>(),
  db.prepare(`SELECT id,equipment_id,title FROM repairs
   WHERE lower(COALESCE(status,'')) NOT LIKE '%complete%'
   AND lower(COALESCE(status,'')) NOT LIKE '%cancel%' ORDER BY id`).all<OpenRepair>()
 ]);
 return {cycles:cycles.results,openRepairs:openRepairs.results};
}

function open(status:string) {
 const value=(status??'').toLowerCase();
 return !value.includes('complete')&&!value.includes('cancel');
}

export function findTuneupWorkCoverage(row:TuneupRow,coverage:TuneupWorkCoverage):Coverage|null {
 const keys=tuneupCycleKeys(row);
 const sameRule=coverage.cycles.filter(c=>c.equipment_id===row.equipment_id&&c.rule_id===row.rule_id);
 const baselineCycleId=sameRule.find(c=>c.repair_id===row.baselineRepairId)?.id;
 const newerThanBaseline=(cycle:Cycle)=>row.baselineSource!=='verified'&&(row.baselineRepairId===null||(baselineCycleId!==undefined&&cycle.id>baselineCycleId));
 const sameCycle=sameRule.find(c=>c.assignment_at===row.assigned_at && (
  c.baseline_key===keys.current || (newerThanBaseline(c) &&
   [keys.assignedLegacy,keys.legacy].includes(c.baseline_key))));
 if(sameCycle)return {repairId:'repair-'+sameCycle.repair_id,reason:'This service cycle already has a work order ('+sameCycle.status+').',reusable:true};
 const linked=sameRule.find(c=>open(c.status));
 if(linked)return {repairId:'repair-'+linked.repair_id,reason:linked.assignment_at===row.assigned_at?'An open linked work order already covers this service.':'An open work order belongs to an earlier component assignment. Review it before generating another.',reusable:linked.assignment_at===row.assigned_at};
 const title=coverage.openRepairs.find(p=>p.equipment_id===row.equipment_id&&p.title.trim().toLowerCase()===row.item_name.trim().toLowerCase());
 if(title)return {repairId:'repair-'+title.id,reason:'An open repair with the same service name needs review before another work order is created.',reusable:false};
 const uncertain=sameRule.find(c=>c.assignment_at===null&&(c.baseline_key===keys.current||(newerThanBaseline(c)&&[keys.assignedLegacy,keys.legacy].includes(c.baseline_key))));
 if(uncertain)return {repairId:'repair-'+uncertain.repair_id,reason:'An existing service cycle needs its component assignment reviewed.',reusable:false};
 return null;
}

// The checks run inside the same D1 transaction as the insert, including a
// revoked approval or a component/service completion changed after the preview.
function snapshotGuard(row:TuneupRow,userId:number,automationSignature?:string) {
 const values:SqlValue[]=[row.equipment_id,row.rule_id,row.assigned_at,row.current_mileage,row.item_name,row.group_name,row.rule_version,
  row.mileage_interval,row.time_interval_days,row.warning_miles,row.warning_days,row.override_reason];
 let sql=`EXISTS(SELECT 1 FROM equipment_tuneup_components a
  JOIN tuneup_component_rules r ON r.group_id=a.group_id
  JOIN equipment e ON e.id=a.equipment_id
  JOIN tuneup_component_groups g ON g.id=a.group_id
  JOIN tuneup_component_types t ON t.kind=g.kind AND t.active=1
  LEFT JOIN tuneup_unit_overrides o ON o.equipment_id=e.id AND o.rule_id=r.id AND o.assignment_at=a.assigned_at
  WHERE e.id=? AND r.id=? AND a.assigned_at=? AND e.current_mileage IS ?
   AND r.item_name COLLATE BINARY=? AND g.name COLLATE BINARY=? AND r.version=?
   AND (CASE WHEN o.rule_id IS NULL THEN r.mileage_interval ELSE o.mileage_interval END) IS ?
   AND (CASE WHEN o.rule_id IS NULL THEN r.time_interval_days ELSE o.time_interval_days END) IS ?
   AND COALESCE(o.warning_miles,r.warning_miles)=? AND COALESCE(o.warning_days,r.warning_days)=?
   AND o.reason IS ? AND g.active=1 AND e.active=1 AND e.equipment_type='truck'
   AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL)
  AND (SELECT c.repair_id FROM tuneup_service_completions c
   JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id AND p.status='Completed'
   WHERE c.equipment_id=? AND c.rule_id=? AND c.assignment_at=?
   ORDER BY c.service_date DESC,c.recorded_at DESC,c.repair_id DESC LIMIT 1) IS ?
  AND (SELECT p.id FROM tuneup_component_replacements p JOIN tuneup_replacement_baselines b ON b.replacement_id=p.id
   WHERE p.equipment_id=? AND b.rule_id=? AND p.new_assignment_at=? LIMIT 1) IS ?
  AND (SELECT version FROM tuneup_verified_baselines WHERE equipment_id=? AND rule_id=? AND assignment_at=?) IS ?`;
 values.push(row.equipment_id,row.rule_id,row.assigned_at,row.baselineRepairId,
  row.equipment_id,row.rule_id,row.assigned_at,row.replacementBaselineId,
  row.equipment_id,row.rule_id,row.assigned_at,row.verifiedBaselineVersion);
 if(row.baselineRepairId!==null) {
  sql+=` AND EXISTS(SELECT 1 FROM tuneup_service_completions WHERE repair_id=? AND service_date IS ? AND mileage IS ?)`;
  values.push(row.baselineRepairId,row.baselineDate,row.baselineMileage);
 } else if(row.baselineSource==='verified') {
  sql+=` AND EXISTS(SELECT 1 FROM tuneup_verified_baselines WHERE id=? AND version=? AND service_date IS ? AND mileage IS ?)`;
  values.push(row.verifiedBaselineId,row.verifiedBaselineVersion,row.baselineDate,row.baselineMileage);
 } else if(row.replacementBaselineId!==null) {
  sql+=` AND EXISTS(SELECT 1 FROM tuneup_component_replacements WHERE id=? AND installed_date IS ? AND installed_mileage IS ?)`;
  values.push(row.replacementBaselineId,row.baselineDate,row.baselineMileage);
 } else {
  sql+=` AND (SELECT COUNT(*) FROM tuneup_import_history WHERE equipment_id=? AND lower(trim(item_name))=lower(trim(?)))=1
   AND EXISTS(SELECT 1 FROM tuneup_import_history WHERE equipment_id=? AND lower(trim(item_name))=lower(trim(?))
    AND review_status='matched' AND service_date IS ? AND mileage IS ?)
   AND NOT EXISTS(SELECT 1 FROM tuneup_component_replacements WHERE equipment_id=? AND kind=?)
   AND NOT EXISTS(SELECT 1 FROM tuneup_component_assignment_history WHERE equipment_id=? AND kind=?
    AND old_group_id IS NOT NULL AND old_group_id<>new_group_id)
   AND NOT EXISTS(SELECT 1 FROM equipment_tuneup_components a JOIN tuneup_component_rules r ON r.group_id=a.group_id JOIN tuneup_component_groups g ON g.id=a.group_id JOIN tuneup_component_types t ON t.kind=g.kind AND t.active=1
    WHERE a.equipment_id=? AND a.kind<>? AND g.active=1 AND lower(trim(r.item_name))=lower(trim(?)))`;
  values.push(row.equipment_id,row.item_name,row.equipment_id,row.item_name,row.baselineDate,row.baselineMileage,
   row.equipment_id,row.kind,row.equipment_id,row.kind,row.equipment_id,row.kind,row.item_name);
 }
 if(automationSignature!==undefined) {
  sql+=` AND EXISTS(SELECT 1 FROM tuneup_automation_settings s JOIN tuneup_automation_approvals a
   ON a.equipment_id=? AND a.rule_id=? WHERE s.id=1 AND s.enabled=1 AND a.signature=? AND a.approved_by=?)`;
  values.push(row.equipment_id,row.rule_id,automationSignature,userId);
 }
 return {sql,values};
}

function uncoveredGuard(row:TuneupRow) {
 const keys=tuneupCycleKeys(row);
 return {
  sql:`NOT EXISTS(SELECT 1 FROM tuneup_repair_cycles c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
   WHERE c.equipment_id=? AND c.rule_id=? AND (
    ((c.assignment_at=? OR c.assignment_at IS NULL) AND (c.baseline_key=? OR
     (?=0 AND (? IS NULL OR c.id>(SELECT id FROM tuneup_repair_cycles WHERE repair_id=?)) AND c.baseline_key IN (?,?))))
    OR (lower(COALESCE(p.status,'')) NOT LIKE '%complete%' AND lower(COALESCE(p.status,'')) NOT LIKE '%cancel%')))
   AND NOT EXISTS(SELECT 1 FROM repairs p WHERE p.equipment_id=?
    AND lower(COALESCE(p.status,'')) NOT LIKE '%complete%' AND lower(COALESCE(p.status,'')) NOT LIKE '%cancel%'
    AND lower(trim(p.title))=lower(trim(?)))`,
  values:[row.equipment_id,row.rule_id,row.assigned_at,keys.current,row.baselineSource==='verified'?1:0,row.baselineRepairId,row.baselineRepairId,keys.assignedLegacy,keys.legacy,
   row.equipment_id,row.item_name] as SqlValue[]
 };
}

export class TuneupScheduleChangedError extends Error {}

export async function createTuneupWorkOrderResult(
 db:D1Database,row:TuneupRow,userId:number,options:{automationSignature?:string}={}
):Promise<{repairId:string;created:boolean}> {
 if(row.missing||row.reason||!['Due / overdue','Due soon'].includes(row.status))throw Error('A verified due or upcoming schedule is required.');
 if(options.automationSignature!==undefined&&row.status!=='Due / overdue')throw Error('Automatic work orders require a due service.');
 const key=tuneupCycleKeys(row).current;
 const source='tuneup:'+row.equipment_id+':'+row.rule_id+':'+key;
 const description='Tune-up: '+row.group_name+' / '+row.item_name+'. Complete through the normal shop workflow. Record actual service date and mileage.';
 const fresh=snapshotGuard(row,userId,options.automationSignature);
 const uncovered=uncoveredGuard(row);
 const batch=await db.batch([
  db.prepare(`INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,created_by,assignment_at)
   SELECT ?,?,?,?,? WHERE ${fresh.sql} AND ${uncovered.sql}
   ON CONFLICT(equipment_id,rule_id,baseline_key) DO UPDATE SET assignment_at=excluded.assignment_at
   WHERE tuneup_repair_cycles.repair_id IS NULL`)
   .bind(row.equipment_id,row.rule_id,key,userId,row.assigned_at,...fresh.values,...uncovered.values),
  db.prepare(`INSERT INTO repairs(equipment_id,title,description,status,priority,source,maintenance_source_id,opened_at,updated_at)
   SELECT ?,?,?,'New','2','tuneup',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
   WHERE EXISTS(SELECT 1 FROM tuneup_repair_cycles WHERE equipment_id=? AND rule_id=? AND baseline_key=? AND assignment_at=? AND repair_id IS NULL)
    AND ${fresh.sql} AND ${uncovered.sql} ON CONFLICT DO NOTHING`)
   .bind(row.equipment_id,row.item_name,description,source,row.equipment_id,row.rule_id,key,row.assigned_at,...fresh.values,...uncovered.values),
  db.prepare(`UPDATE tuneup_repair_cycles SET repair_id=(SELECT id FROM repairs WHERE source='tuneup' AND maintenance_source_id=?)
   WHERE equipment_id=? AND rule_id=? AND baseline_key=? AND assignment_at=? AND repair_id IS NULL`)
   .bind(source,row.equipment_id,row.rule_id,key,row.assigned_at)
 ]);
 const cycle=await db.prepare('SELECT repair_id FROM tuneup_repair_cycles WHERE equipment_id=? AND rule_id=? AND baseline_key=? AND assignment_at=?')
  .bind(row.equipment_id,row.rule_id,key,row.assigned_at).first<{repair_id:number|null}>();
 if(cycle?.repair_id)return {repairId:'repair-'+cycle.repair_id,created:(batch[1].meta?.changes??0)>0};
 const covered=findTuneupWorkCoverage(row,await loadTuneupWorkCoverage(db));
 if(covered?.reusable)return {repairId:covered.repairId,created:false};
 if(covered)throw new TuneupScheduleChangedError(covered.reason);
 throw new TuneupScheduleChangedError('The service baseline, component, interval, or automation approval changed. Refresh the preview and try again.');
}

export async function createTuneupWorkOrder(db:D1Database,row:TuneupRow,userId:number) {
 return (await createTuneupWorkOrderResult(db,row,userId)).repairId;
}
