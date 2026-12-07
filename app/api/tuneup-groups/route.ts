import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {isTuneupComponentKind} from '@/lib/tuneup-component-kinds';

function id(v:unknown){const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)throw new Error('Select a valid record.');return n;}
function name(v:unknown){const s=String(v??'').trim();if(!s||s.length>120)throw new Error('Enter a name (120 characters maximum).');return s;}
function num(v:unknown,min:number){if(v==null||v==='')return null;const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>100000000)throw new Error('Enter a valid whole number (100,000,000 maximum).');return n;}
async function access(req:Request){const u=await getSessionUser(env.DB,req);return u&&(u.role==='manager'||u.role==='admin')?u:null;}
export async function GET(req:Request){
 if(!await access(req))return Response.json({error:'Manager or administrator access required.'},{status:403});
 const db=env.DB;
 const [groups,rules,equipment,assignments]=await Promise.all([
 db.prepare('SELECT * FROM tuneup_component_groups ORDER BY kind,name').all(),
 db.prepare('SELECT * FROM tuneup_component_rules ORDER BY group_id,item_name').all(),
 db.prepare("SELECT id,unit,engine,current_mileage FROM equipment WHERE active=1 AND archived_at IS NULL AND merged_into_equipment_id IS NULL AND equipment_type='truck' ORDER BY unit").all(),
 db.prepare('SELECT a.* FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id WHERE e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL').all()
 ]);
 return Response.json({groups:groups.results,rules:rules.results,equipment:equipment.results,assignments:assignments.results},{headers:{'cache-control':'no-store'}});
}
export async function POST(req:Request){
 const u=await access(req);if(!u)return Response.json({error:'Manager or administrator access required.'},{status:403});
 try{
 const b=await req.json() as Record<string,unknown>;const db=env.DB;
 if(b.action==='group'){
 const kind=String(b.kind);if(!isTuneupComponentKind(kind))throw new Error('Choose a component type.');
 await db.prepare('INSERT INTO tuneup_component_groups(kind,name) VALUES(?,?)').bind(kind,name(b.name)).run();
 }else if(b.action==='rule'){
 const g=id(b.groupId);const miles=num(b.miles,1),days=num(b.days,1);
 const warningMiles=num(b.warningMiles,0)??0,warningDays=num(b.warningDays,0)??0;
 if(miles==null&&days==null)throw new Error('Set a mileage or time interval.');
 if((days!==null&&days>36500)||(miles!==null&&warningMiles>miles)||(days!==null&&warningDays>days))throw new Error('Check interval and warning limits.');
 if(!await db.prepare('SELECT id FROM tuneup_component_groups WHERE id=? AND active=1').bind(g).first())throw new Error('Group is not active.');
 await db.prepare('INSERT INTO tuneup_component_rules(group_id,item_name,mileage_interval,time_interval_days,warning_miles,warning_days) VALUES(?,?,?,?,?,?) ON CONFLICT(group_id,item_name) DO UPDATE SET mileage_interval=excluded.mileage_interval,time_interval_days=excluded.time_interval_days,warning_miles=excluded.warning_miles,warning_days=excluded.warning_days').bind(g,name(b.name),miles,days,warningMiles,warningDays).run();
 }else if(b.action==='assign'){
 const g=id(b.groupId),e=id(b.equipmentId);
 const group=await db.prepare('SELECT kind FROM tuneup_component_groups WHERE id=? AND active=1').bind(g).first<{kind:string}>();
 if(!group)throw new Error('Group is not active.');
 if(!await db.prepare("SELECT id FROM equipment WHERE id=? AND active=1 AND archived_at IS NULL AND merged_into_equipment_id IS NULL AND equipment_type='truck'").bind(e).first())throw new Error('Select an active truck.');
 const assignmentAt=new Date().toISOString()+'#'+crypto.randomUUID();
 await db.batch([
 db.prepare('INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by) SELECT ?,?,(SELECT group_id FROM equipment_tuneup_components WHERE equipment_id=? AND kind=?),?,? WHERE NOT EXISTS(SELECT 1 FROM equipment_tuneup_components WHERE equipment_id=? AND kind=? AND group_id=?)').bind(e,group.kind,e,group.kind,g,u.id,e,group.kind,g),
 db.prepare('INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at) VALUES(?,?,?,?) ON CONFLICT(equipment_id,kind) DO UPDATE SET group_id=excluded.group_id,assigned_at=excluded.assigned_at WHERE group_id<>excluded.group_id').bind(e,group.kind,g,assignmentAt)
 ]);
 }else throw new Error('Unknown action.');
 return Response.json({ok:true});
 }catch(error){return Response.json({error:error instanceof Error?error.message:'Save failed.'},{status:400});}
}
