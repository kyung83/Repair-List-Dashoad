import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
export async function GET(req:Request){
 const u=await getSessionUser(env.DB,req);if(!u||!['manager','admin'].includes(u.role))return Response.json({error:'Access denied.'},{status:403});
 const history=await env.DB.prepare("SELECT p.*,e.unit,old.name old_group,new.name new_group,(SELECT group_concat(r.item_name,', ') FROM tuneup_replacement_baselines b JOIN tuneup_component_rules r ON r.id=b.rule_id WHERE b.replacement_id=p.id) services FROM tuneup_component_replacements p JOIN equipment e ON e.id=p.equipment_id JOIN tuneup_component_groups old ON old.id=p.old_group_id JOIN tuneup_component_groups new ON new.id=p.new_group_id ORDER BY p.id DESC LIMIT 1000").all();
 return Response.json({history:history.results});
}
export async function POST(req:Request){
 const u=await getSessionUser(env.DB,req);if(!u||!['manager','admin'].includes(u.role))return Response.json({error:'Access denied.'},{status:403});
 try{
 const b=await req.json() as Record<string,unknown>,db=env.DB;
 const e=Number(b.equipmentId),g=Number(b.groupId),kind=String(b.kind??''),date=String(b.date??''),m=Number(b.mileage),notes=String(b.notes??'').trim().slice(0,2000);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const parsed=Date.parse(date+'T00:00:00Z');
 if(!Number.isSafeInteger(e)||e<=0||!Number.isSafeInteger(g)||g<=0||!/^\d+$/.test(String(b.mileage??''))||!Number.isSafeInteger(m)||m<0||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==date||date>today||date<'1990-01-01'||!notes||b.confirm!==true)throw Error('Confirm truck, group, installation date, mileage and notes.');
 const current=await db.prepare("SELECT a.group_id,a.assigned_at FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id JOIN tuneup_component_groups g ON g.id=? AND g.kind=a.kind AND g.active=1 WHERE a.equipment_id=? AND a.kind=? AND e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL").bind(g,e,kind).first<{group_id:number;assigned_at:string}>();
 if(!current||current.assigned_at!==b.assignmentAt)throw Error('Component assignment changed. Refresh.');
 const open=await db.prepare("SELECT 1 FROM tuneup_repair_cycles c JOIN repairs p ON p.id=c.repair_id JOIN tuneup_component_rules r ON r.id=c.rule_id WHERE c.equipment_id=? AND r.group_id=? AND lower(p.status) NOT LIKE '%complete%' AND lower(p.status) NOT LIKE '%cancel%' LIMIT 1").bind(e,current.group_id).first();
 if(open)throw Error('Resolve outstanding linked tune-up repairs before replacing this component.');
 const ids=Array.isArray(b.ruleIds)?[...new Set(b.ruleIds.map(Number))]:[];
 const rules=await db.prepare("SELECT id FROM tuneup_component_rules WHERE group_id=?").bind(g).all<{id:number}>();
 if(ids.some(i=>!rules.results.some(r=>r.id===i)))throw Error('Invalid service selection.');
 const at=new Date().toISOString()+'#'+crypto.randomUUID();
 await db.batch([db.prepare("INSERT INTO tuneup_component_replacements(equipment_id,kind,old_group_id,new_group_id,old_assignment_at,new_assignment_at,installed_date,installed_mileage,serial_number,notes,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(e,kind,current.group_id,g,current.assigned_at,at,date,m,String(b.serial??'').trim().slice(0,120)||null,notes,u.id),...ids.map(i=>db.prepare("INSERT INTO tuneup_replacement_baselines(replacement_id,rule_id) SELECT id,? FROM tuneup_component_replacements WHERE new_assignment_at=?").bind(i,at))]);
 return Response.json({ok:true});
 }catch(e){return Response.json({error:e instanceof Error?e.message:'Replacement failed.'},{status:400});}
}
