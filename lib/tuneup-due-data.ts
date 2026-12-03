import {calculateTuneupDue} from '@/lib/tuneup-due.mjs';
type RuleRow={equipment_id:number;unit:string;current_mileage:number|null;kind:string;group_name:string;rule_id:number;item_name:string;mileage_interval:number|null;time_interval_days:number|null;warning_miles:number;warning_days:number;changed:number;assigned_at:string;override_reason:string|null};
type History={equipment_id:number;item_name:string;service_date:string|null;mileage:number|null;review_status:string};
export async function loadTuneupDue(db:D1Database){
 const [rules,history,completions,replacements]=await Promise.all([
 db.prepare("SELECT e.id equipment_id,e.unit,e.current_mileage,a.kind,a.assigned_at,g.name group_name,r.id rule_id,r.item_name,CASE WHEN o.rule_id IS NULL THEN r.mileage_interval ELSE o.mileage_interval END mileage_interval,CASE WHEN o.rule_id IS NULL THEN r.time_interval_days ELSE o.time_interval_days END time_interval_days,COALESCE(o.warning_miles,r.warning_miles) warning_miles,COALESCE(o.warning_days,r.warning_days) warning_days,o.reason override_reason,(EXISTS(SELECT 1 FROM tuneup_component_replacements p WHERE p.equipment_id=e.id AND p.kind=a.kind) OR EXISTS(SELECT 1 FROM tuneup_component_assignment_history h WHERE h.equipment_id=e.id AND h.kind=a.kind AND h.old_group_id IS NOT NULL AND h.old_group_id<>h.new_group_id)) changed FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id JOIN tuneup_component_groups g ON g.id=a.group_id AND g.active=1 JOIN tuneup_component_rules r ON r.group_id=g.id LEFT JOIN tuneup_unit_overrides o ON o.equipment_id=e.id AND o.rule_id=r.id AND o.assignment_at=a.assigned_at WHERE e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL AND e.equipment_type='truck' ORDER BY e.unit,r.item_name").all<RuleRow>(),
 db.prepare("SELECT equipment_id,item_name,service_date,mileage,review_status FROM tuneup_import_history WHERE equipment_id IS NOT NULL").all<History>(),
 db.prepare("SELECT c.equipment_id,c.rule_id,c.assignment_at,c.service_date,c.mileage,c.repair_id FROM tuneup_service_completions c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id AND p.status='Completed' ORDER BY c.service_date DESC,c.recorded_at DESC,c.repair_id DESC").all<{equipment_id:number;rule_id:number;assignment_at:string;service_date:string;mileage:number;repair_id:number}>(),
 db.prepare("SELECT p.id,p.equipment_id,p.new_assignment_at,b.rule_id,p.installed_date service_date,p.installed_mileage mileage FROM tuneup_component_replacements p JOIN tuneup_replacement_baselines b ON b.replacement_id=p.id").all<{id:number;equipment_id:number;new_assignment_at:string;rule_id:number;service_date:string;mileage:number}>()
 ]);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const index=new Map<string,History[]>();
 for(const h of history.results){const k=h.equipment_id+'|'+h.item_name.trim().toLowerCase();const a=index.get(k)||[];a.push(h);index.set(k,a);}
 const completionIndex=new Map<string,typeof completions.results[number]>();
 for(const c of completions.results){const k=JSON.stringify([c.equipment_id,c.rule_id,c.assignment_at]);if(!completionIndex.has(k))completionIndex.set(k,c);}
 const replacementIndex=new Map(replacements.results.map(p=>[JSON.stringify([p.equipment_id,p.rule_id,p.new_assignment_at]),p]));
 const rows=rules.results.map(r=>{
 const replacement=replacementIndex.get(JSON.stringify([r.equipment_id,r.rule_id,r.assigned_at]));
 const completed=completionIndex.get(JSON.stringify([r.equipment_id,r.rule_id,r.assigned_at]));
 const candidates=index.get(r.equipment_id+'|'+r.item_name.trim().toLowerCase())||[];
 const baseline=completed??replacement??(candidates.length===1&&candidates[0].review_status==='matched'&&!r.changed?candidates[0]:null);
 const excluded=!completed&&!replacement&&candidates.length===1&&candidates[0].review_status==='not_applicable'&&!r.changed;
 const calculation=calculateTuneupDue(r,baseline,r.current_mileage,today);
 return {...r,...calculation,status:excluded?'Not applicable':calculation.status,baselineDate:baseline?.service_date??null,baselineMileage:baseline?.mileage??null,baselineRepairId:completed?.repair_id??null,replacementBaselineId:replacement?.id??null,reason:completed||replacement?null:r.changed?'Component group changed; confirm new baseline':candidates.length>1?'Multiple imported entries; review baseline':candidates.some(h=>h.review_status==='review')?'Imported entry requires review':null};
 });
 return rows;
}
