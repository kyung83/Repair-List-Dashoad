import {calculateTuneupDue} from '@/lib/tuneup-due.mjs';
type RuleRow={equipment_id:number;unit:string;current_mileage:number|null;kind:string;group_name:string;rule_id:number;rule_version:string;item_name:string;mileage_interval:number|null;time_interval_days:number|null;warning_miles:number;warning_days:number;changed:number;assigned_at:string;override_reason:string|null};
type History={id:number;equipment_id:number;item_name:string;service_date:string|null;mileage:number|null;review_status:string};
type VerifiedBaseline={id:number;equipment_id:number;rule_id:number;assignment_at:string;service_date:string|null;mileage:number|null;notes:string;version:string};
export async function loadTuneupDue(db:D1Database){
 const [rules,history,completions,replacements,verifiedBaselines]=await Promise.all([
 db.prepare("SELECT e.id equipment_id,e.unit,e.current_mileage,a.kind,a.assigned_at,g.name group_name,r.id rule_id,r.version rule_version,r.item_name,CASE WHEN o.rule_id IS NULL THEN r.mileage_interval ELSE o.mileage_interval END mileage_interval,CASE WHEN o.rule_id IS NULL THEN r.time_interval_days ELSE o.time_interval_days END time_interval_days,COALESCE(o.warning_miles,r.warning_miles) warning_miles,COALESCE(o.warning_days,r.warning_days) warning_days,o.reason override_reason,(EXISTS(SELECT 1 FROM tuneup_component_replacements p WHERE p.equipment_id=e.id AND p.kind=a.kind) OR EXISTS(SELECT 1 FROM tuneup_component_assignment_history h WHERE h.equipment_id=e.id AND h.kind=a.kind AND h.old_group_id IS NOT NULL AND h.old_group_id<>h.new_group_id)) changed FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id JOIN tuneup_component_groups g ON g.id=a.group_id AND g.active=1 JOIN tuneup_component_types t ON t.kind=g.kind AND t.active=1 JOIN tuneup_component_rules r ON r.group_id=g.id LEFT JOIN tuneup_unit_overrides o ON o.equipment_id=e.id AND o.rule_id=r.id AND o.assignment_at=a.assigned_at WHERE e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL AND e.equipment_type='truck' ORDER BY e.unit,r.item_name").all<RuleRow>(),
 db.prepare("SELECT id,equipment_id,item_name,service_date,mileage,review_status FROM tuneup_import_history WHERE equipment_id IS NOT NULL ORDER BY id").all<History>(),
 db.prepare("SELECT c.equipment_id,c.rule_id,c.assignment_at,c.service_date,c.mileage,c.repair_id FROM tuneup_service_completions c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id AND p.status='Completed' ORDER BY c.service_date DESC,c.recorded_at DESC,c.repair_id DESC").all<{equipment_id:number;rule_id:number;assignment_at:string;service_date:string;mileage:number;repair_id:number}>(),
 db.prepare("SELECT p.id,p.equipment_id,p.new_assignment_at,b.rule_id,p.installed_date service_date,p.installed_mileage mileage FROM tuneup_component_replacements p JOIN tuneup_replacement_baselines b ON b.replacement_id=p.id").all<{id:number;equipment_id:number;new_assignment_at:string;rule_id:number;service_date:string;mileage:number}>(),
 db.prepare('SELECT id,equipment_id,rule_id,assignment_at,service_date,mileage,notes,version FROM tuneup_verified_baselines').all<VerifiedBaseline>()
 ]);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const index=new Map<string,History[]>();
 for(const h of history.results){const k=h.equipment_id+'|'+h.item_name.trim().toLowerCase();const a=index.get(k)||[];a.push(h);index.set(k,a);}
 const completionIndex=new Map<string,typeof completions.results[number]>();
 for(const c of completions.results){const k=JSON.stringify([c.equipment_id,c.rule_id,c.assignment_at]);if(!completionIndex.has(k))completionIndex.set(k,c);}
 const replacementIndex=new Map(replacements.results.map(p=>[JSON.stringify([p.equipment_id,p.rule_id,p.new_assignment_at]),p]));
 const verifiedIndex=new Map(verifiedBaselines.results.map(v=>[JSON.stringify([v.equipment_id,v.rule_id,v.assignment_at]),v]));
 const nameKinds=new Map<string,Set<string>>();
 for(const r of rules.results){const key=r.equipment_id+'|'+r.item_name.trim().toLowerCase();const kinds=nameKinds.get(key)||new Set<string>();kinds.add(r.kind);nameKinds.set(key,kinds);}
 return rules.results.map(r=>{
 const key=JSON.stringify([r.equipment_id,r.rule_id,r.assigned_at]);
 const replacement=replacementIndex.get(key),completed=completionIndex.get(key),verified=verifiedIndex.get(key);
 const candidates=index.get(r.equipment_id+'|'+r.item_name.trim().toLowerCase())||[];
 const ambiguous=(nameKinds.get(r.equipment_id+'|'+r.item_name.trim().toLowerCase())?.size??0)>1;
 const imported=candidates.length===1&&candidates[0].review_status==='matched'&&!r.changed&&!ambiguous?candidates[0]:null;
 const baseline=completed??verified??replacement??imported;
 const excluded=!completed&&!verified&&!replacement&&candidates.length===1&&candidates[0].review_status==='not_applicable'&&!r.changed&&!ambiguous;
 const calculation=calculateTuneupDue(r,baseline,r.current_mileage,today);
 const baselineSource=completed?'completed':verified?'verified':replacement?'replacement':imported?'imported':excluded?'not_applicable':'none';
 return {...r,...calculation,status:excluded?'Not applicable':calculation.status,
  baselineDate:baseline?.service_date??null,baselineMileage:baseline?.mileage??null,
  baselineRepairId:completed?.repair_id??null,replacementBaselineId:replacement?.id??null,
  ruleVersion:JSON.stringify([r.rule_version,r.mileage_interval,r.time_interval_days,r.warning_miles,r.warning_days,r.override_reason]),
  baselineSource,verifiedBaselineId:verified?.id??null,verifiedBaselineVersion:verified?.version??null,verifiedBaselineNotes:verified?.notes??null,
  baselineVersion:JSON.stringify({assignment:r.assigned_at,completed:completed?[completed.repair_id,completed.service_date,completed.mileage]:null,verified:verified?[verified.id,verified.version]:null,replacement:replacement?[replacement.id,replacement.service_date,replacement.mileage]:null,imports:candidates.map(h=>[h.id,h.service_date,h.mileage,h.review_status]),changed:r.changed}),
  reason:completed||verified||replacement?null:ambiguous?'Service name is shared by different components; verify a separate baseline':r.changed?'Component group changed; confirm new baseline':candidates.length>1?'Multiple imported entries; review baseline':candidates.some(h=>h.review_status==='review')?'Imported entry requires review':null
 };
 });
}
