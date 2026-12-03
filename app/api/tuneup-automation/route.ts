import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {previewTuneupAutomation,scheduleSignature} from '@/lib/tuneup-automation';
export async function GET(req:Request){
 const u=await getSessionUser(env.DB,req);if(!u||!['manager','admin'].includes(u.role))return Response.json({error:'Access denied.'},{status:403});
 return Response.json(await previewTuneupAutomation(env.DB),{headers:{'cache-control':'no-store'}});
}
export async function POST(req:Request){
 const u=await getSessionUser(env.DB,req);if(!u||!['manager','admin'].includes(u.role))return Response.json({error:'Access denied.'},{status:403});
 try{
 const b=await req.json() as Record<string,unknown>,db=env.DB;
 if(b.action==='disable'||b.action==='enable'){
 const enabled=b.action==='enable'?1:0;
 if(enabled&&(b.confirm!==true||u.role!=='admin'))throw Error('Administrator confirmation is required to enable automation.');
 const preview=enabled?await previewTuneupAutomation(db):null;
 if(enabled&&!preview?.rows.some(r=>r.approved))throw Error('Approve verified schedules before enabling.');
 await db.batch([db.prepare('UPDATE tuneup_automation_settings SET enabled=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=1').bind(enabled,u.id),db.prepare('INSERT INTO tuneup_automation_events(action,details,user_id) VALUES(?,?,?)').bind(String(b.action),'Master switch',u.id)]);
 }else if(b.action==='approve'||b.action==='revoke'){
 const e=Number(b.equipmentId),r=Number(b.ruleId);
 if(!Number.isSafeInteger(e)||e<=0||!Number.isSafeInteger(r)||r<=0)throw Error('Invalid schedule.');
 if(b.action==='approve'){
 const row=(await previewTuneupAutomation(db)).rows.find(x=>x.equipment_id===e&&x.rule_id===r);
 if(!row||row.missing||row.reason||row.status==='Not applicable'||b.confirm!==true||b.signature!==scheduleSignature(row))throw Error('Verify the interval and baseline, then refresh and confirm.');
 await db.batch([db.prepare('INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by) VALUES(?,?,?,?) ON CONFLICT(equipment_id,rule_id) DO UPDATE SET signature=excluded.signature,approved_by=excluded.approved_by,approved_at=CURRENT_TIMESTAMP').bind(e,r,scheduleSignature(row),u.id),db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('approve',?,?,?,?)").bind(e,r,scheduleSignature(row),u.id)]);
 }else await db.batch([db.prepare('DELETE FROM tuneup_automation_approvals WHERE equipment_id=? AND rule_id=?').bind(e,r),db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('revoke',?,?,?,?)").bind(e,r,'Approval withdrawn',u.id)]);
 }else throw Error('Unknown action.');
 return Response.json({ok:true});
 }catch(e){return Response.json({error:e instanceof Error?e.message:'Action failed.'},{status:400});}
}
