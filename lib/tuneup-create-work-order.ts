import {loadTuneupDue} from './tuneup-due-data';
export type TuneupRow=Awaited<ReturnType<typeof loadTuneupDue>>[number];
export async function createTuneupWorkOrder(db:D1Database,row:TuneupRow,userId:number){
 if(row.missing||row.reason||!['Due / overdue','Due soon'].includes(row.status))throw Error('A verified due or upcoming schedule is required.');
 const equipmentId=row.equipment_id,ruleId=row.rule_id;
 const key=JSON.stringify([row.assigned_at,row.baselineDate,row.baselineMileage]);
 const source='tuneup:'+equipmentId+':'+ruleId+':'+key;
 const description='Tune-up: '+row.group_name+' / '+row.item_name+'. Complete through the normal shop workflow. Record actual service date and mileage.';
 await db.batch([
 db.prepare("INSERT INTO tuneup_repair_cycles(equipment_id,rule_id,baseline_key,created_by) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM equipment_tuneup_components a JOIN tuneup_component_rules r ON r.group_id=a.group_id JOIN equipment e ON e.id=a.equipment_id JOIN tuneup_component_groups g ON g.id=a.group_id WHERE e.id=? AND r.id=? AND a.assigned_at=? AND g.active=1 AND e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL) ON CONFLICT(equipment_id,rule_id,baseline_key) DO NOTHING").bind(equipmentId,ruleId,key,userId,equipmentId,ruleId,row.assigned_at),
 db.prepare("INSERT INTO repairs(equipment_id,title,description,status,priority,source,maintenance_source_id,opened_at,updated_at) SELECT ?,?,?,'New','2','tuneup',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP WHERE EXISTS(SELECT 1 FROM tuneup_repair_cycles c WHERE c.equipment_id=? AND c.rule_id=? AND c.baseline_key=? AND c.repair_id IS NULL) AND NOT EXISTS(SELECT 1 FROM repairs r WHERE r.equipment_id=? AND lower(COALESCE(r.status,'')) NOT LIKE '%complete%' AND (r.maintenance_source_id=? OR lower(trim(r.title))=lower(trim(?)))) ON CONFLICT DO NOTHING").bind(equipmentId,row.item_name,description,source,equipmentId,ruleId,key,equipmentId,source,row.item_name),
 db.prepare("UPDATE tuneup_repair_cycles SET repair_id=(SELECT id FROM repairs WHERE source='tuneup' AND maintenance_source_id=?) WHERE equipment_id=? AND rule_id=? AND baseline_key=? AND repair_id IS NULL").bind(source,equipmentId,ruleId,key)
 ]);
 const cycle=await db.prepare('SELECT repair_id FROM tuneup_repair_cycles WHERE equipment_id=? AND rule_id=? AND baseline_key=?').bind(equipmentId,ruleId,key).first<{repair_id:number|null}>();
 if(!cycle?.repair_id)throw Error('An existing repair may already cover this service. Review the Repair Board first.');

 return 'repair-'+cycle.repair_id;
}
