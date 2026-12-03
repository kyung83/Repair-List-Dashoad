import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {previewTuneupAutomation,scheduleSignature} from '@/lib/tuneup-automation';

export async function GET(req:Request){
 const user=await getSessionUser(env.DB,req);
 if(!user||!['manager','admin'].includes(user.role))return Response.json({error:'Manager or administrator access required.'},{status:403});
 const [preview,events]=await Promise.all([
  previewTuneupAutomation(env.DB),
  env.DB.prepare(`SELECT ev.id,ev.action,ev.details,ev.created_at,e.unit,r.item_name,u.display_name AS actor
   FROM tuneup_automation_events ev
   LEFT JOIN equipment e ON e.id=ev.equipment_id
   LEFT JOIN tuneup_component_rules r ON r.id=ev.rule_id
   LEFT JOIN app_users u ON u.id=ev.user_id
   ORDER BY ev.id DESC LIMIT 50`).all(),
 ]);
 return Response.json({...preview,canEnable:user.role==='admin',events:events.results},{headers:{'cache-control':'no-store'}});
}

export async function POST(req:Request){
 const user=await getSessionUser(env.DB,req);
 if(!user||!['manager','admin'].includes(user.role))return Response.json({error:'Manager or administrator access required.'},{status:403});
 try{
  const body=await req.json() as Record<string,unknown>,db=env.DB;
  if(body.action==='disable'||body.action==='enable'){
   const enabled=body.action==='enable'?1:0;
   if(enabled&&user.role!=='admin')return Response.json({error:'An administrator must enable automatic generation.'},{status:403});
   if(enabled&&body.confirm!==true)throw Error('Confirm that verified schedules should create repairs automatically.');
   const preview=enabled?await previewTuneupAutomation(db):null;
   if(enabled&&!preview?.rows.some(row=>row.approved&&!row.missing&&!row.reason&&row.status!=='Not applicable'))throw Error('Approve a verified schedule before enabling automatic generation.');
   await db.batch([
    db.prepare('UPDATE tuneup_automation_settings SET enabled=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=1').bind(enabled,user.id),
    db.prepare('INSERT INTO tuneup_automation_events(action,details,user_id) VALUES(?,?,?)').bind(String(body.action),'Master switch',user.id),
   ]);
  }else if(body.action==='approve'||body.action==='revoke'){
   const equipmentId=Number(body.equipmentId),ruleId=Number(body.ruleId);
   if(!Number.isSafeInteger(equipmentId)||equipmentId<=0||!Number.isSafeInteger(ruleId)||ruleId<=0)throw Error('Invalid schedule.');
   if(body.action==='approve'){
    const row=(await previewTuneupAutomation(db)).rows.find(item=>item.equipment_id===equipmentId&&item.rule_id===ruleId);
    if(!row||row.missing||row.reason||row.status==='Not applicable'||body.confirm!==true||body.signature!==scheduleSignature(row))throw Error('The interval or baseline needs review. Refresh, verify the schedule, then confirm.');
    await db.batch([
     db.prepare('INSERT INTO tuneup_automation_approvals(equipment_id,rule_id,signature,approved_by) VALUES(?,?,?,?) ON CONFLICT(equipment_id,rule_id) DO UPDATE SET signature=excluded.signature,approved_by=excluded.approved_by,approved_at=CURRENT_TIMESTAMP').bind(equipmentId,ruleId,scheduleSignature(row),user.id),
     db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('approve',?,?,?,?)").bind(equipmentId,ruleId,scheduleSignature(row),user.id),
    ]);
   }else{
    await db.batch([
     db.prepare('DELETE FROM tuneup_automation_approvals WHERE equipment_id=? AND rule_id=?').bind(equipmentId,ruleId),
     db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('revoke',?,?,?,?)").bind(equipmentId,ruleId,'Approval withdrawn',user.id),
    ]);
   }
  }else throw Error('Unknown action.');
  return Response.json({ok:true});
 }catch(error){
  return Response.json({error:error instanceof Error?error.message:'Action failed.'},{status:400});
 }
}
