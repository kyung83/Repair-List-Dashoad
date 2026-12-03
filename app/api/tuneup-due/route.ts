import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {calculateTuneupDue} from '@/lib/tuneup-due.mjs';
type RuleRow={equipment_id:number;unit:string;current_mileage:number|null;kind:string;group_name:string;rule_id:number;item_name:string;mileage_interval:number|null;time_interval_days:number|null;warning_miles:number;warning_days:number;changed:number};
type History={equipment_id:number;item_name:string;service_date:string|null;mileage:number|null;review_status:string};
export async function GET(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||(user.role!=='manager'&&user.role!=='admin'))return Response.json({error:'Manager or administrator access required.'},{status:403});
 const [rules,history]=await Promise.all([
 env.DB.prepare("SELECT e.id equipment_id,e.unit,e.current_mileage,a.kind,g.name group_name,r.id rule_id,r.item_name,r.mileage_interval,r.time_interval_days,r.warning_miles,r.warning_days,EXISTS(SELECT 1 FROM tuneup_component_assignment_history h WHERE h.equipment_id=e.id AND h.kind=a.kind AND h.old_group_id IS NOT NULL AND h.old_group_id<>h.new_group_id) changed FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id JOIN tuneup_component_groups g ON g.id=a.group_id AND g.active=1 JOIN tuneup_component_rules r ON r.group_id=g.id WHERE e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL AND e.equipment_type='truck' ORDER BY e.unit,r.item_name").all<RuleRow>(),
 env.DB.prepare("SELECT equipment_id,item_name,service_date,mileage,review_status FROM tuneup_import_history WHERE equipment_id IS NOT NULL").all<History>()
 ]);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const index=new Map<string,History[]>();
 for(const h of history.results){const k=h.equipment_id+'|'+h.item_name.trim().toLowerCase();const a=index.get(k)||[];a.push(h);index.set(k,a);}
 const rows=rules.results.map(r=>{
 const candidates=index.get(r.equipment_id+'|'+r.item_name.trim().toLowerCase())||[];
 const baseline=candidates.length===1&&candidates[0].review_status==='matched'&&!r.changed?candidates[0]:null;
 const excluded=candidates.length===1&&candidates[0].review_status==='not_applicable'&&!r.changed;
 const calculation=calculateTuneupDue(r,baseline,r.current_mileage,today);
 return {...r,...calculation,status:excluded?'Not applicable':calculation.status,baselineDate:baseline?.service_date??null,baselineMileage:baseline?.mileage??null,reason:r.changed?'Component group changed; confirm new baseline':candidates.length>1?'Multiple imported entries; review baseline':candidates.some(h=>h.review_status==='review')?'Imported entry requires review':null};
 });
 return Response.json({rows,automaticRepairs:false},{headers:{'cache-control':'no-store'}});
}
