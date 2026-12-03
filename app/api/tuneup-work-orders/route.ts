import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {createTuneupWorkOrder} from '@/lib/tuneup-create-work-order';
import {loadTuneupDue} from '@/lib/tuneup-due-data';
export async function POST(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||(user.role!=='manager'&&user.role!=='admin'))return Response.json({error:'Manager or administrator access required.'},{status:403});
 try{
 const body=await request.json() as Record<string,unknown>;
 const equipmentId=Number(body.equipmentId),ruleId=Number(body.ruleId);
 if(body.confirm!==true||!Number.isSafeInteger(equipmentId)||equipmentId<=0||!Number.isSafeInteger(ruleId)||ruleId<=0)throw Error('Confirm a valid tune-up schedule.');
 const db=env.DB;
 const row=(await loadTuneupDue(db)).find(r=>r.equipment_id===equipmentId&&r.rule_id===ruleId);
 if(!row||row.missing||row.reason||!['Due / overdue','Due soon'].includes(row.status))throw Error('A verified due or upcoming schedule is required.');
 const repairId=await createTuneupWorkOrder(db,row,user.id);
 return Response.json({ok:true,repairId:repairId});
 }catch(error){return Response.json({error:error instanceof Error?error.message:'Unable to create linked repair.'},{status:400});}
}
