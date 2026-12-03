import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
function num(v:unknown,min:number){if(v==null||v==='')return null;const s=String(v);const n=Number(s);if(!/^\d+$/.test(s)||!Number.isSafeInteger(n)||n<min||n>100000000)throw Error('Enter a valid whole number.');return n;}
export async function POST(request:Request){
 const u=await getSessionUser(env.DB,request);
 if(!u||!['manager','admin'].includes(u.role))return Response.json({error:'Manager or administrator access required.'},{status:403});
 try{
 const b=await request.json() as Record<string,unknown>;
 const equipmentId=num(b.equipmentId,1),ruleId=num(b.ruleId,1);
 if(!equipmentId||!ruleId||!['save','reset'].includes(String(b.action)))throw Error('Select a valid schedule and action.');
 const reason=String(b.reason??'').trim().slice(0,500);if(!reason)throw Error('Enter a reason.');
 const db=env.DB;
 const row=await db.prepare("SELECT a.assigned_at FROM equipment_tuneup_components a JOIN tuneup_component_rules r ON r.group_id=a.group_id JOIN tuneup_component_groups g ON g.id=a.group_id JOIN equipment e ON e.id=a.equipment_id WHERE e.id=? AND r.id=? AND e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL AND g.active=1").bind(equipmentId,ruleId).first<{assigned_at:string}>();
 if(!row||row.assigned_at!==b.assignmentAt)throw Error('Component assignment changed. Refresh the dashboard.');
 const at=row.assigned_at;
 if(b.action==='reset'){
 await db.batch([db.prepare("INSERT INTO tuneup_override_events(equipment_id,rule_id,assignment_at,action,details,user_id) VALUES(?,?,?,'reset',?,?)").bind(equipmentId,ruleId,at,reason,u.id),db.prepare("DELETE FROM tuneup_unit_overrides WHERE equipment_id=? AND rule_id=? AND assignment_at=?").bind(equipmentId,ruleId,at)]);
 }else{
 const miles=num(b.miles,1),days=num(b.days,1),wm=num(b.warningMiles,0)??0,wd=num(b.warningDays,0)??0;
 if(miles===null&&days===null)throw Error('Enter mileage or calendar interval.');
 if((days!==null&&days>36500)||(miles!==null&&wm>miles)||(days!==null&&wd>days))throw Error('Check interval and warning limits.');
 const details=JSON.stringify({miles,days,warningMiles:wm,warningDays:wd,reason});
 await db.batch([db.prepare("INSERT INTO tuneup_override_events(equipment_id,rule_id,assignment_at,action,details,user_id) VALUES(?,?,?,'save',?,?)").bind(equipmentId,ruleId,at,details,u.id),db.prepare("INSERT INTO tuneup_unit_overrides(equipment_id,rule_id,assignment_at,mileage_interval,time_interval_days,warning_miles,warning_days,reason,updated_by) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(equipment_id,rule_id,assignment_at) DO UPDATE SET mileage_interval=excluded.mileage_interval,time_interval_days=excluded.time_interval_days,warning_miles=excluded.warning_miles,warning_days=excluded.warning_days,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").bind(equipmentId,ruleId,at,miles,days,wm,wd,reason,u.id)]);
 }
 return Response.json({ok:true});
 }catch(e){return Response.json({error:e instanceof Error?e.message:'Override failed.'},{status:400});}
}
