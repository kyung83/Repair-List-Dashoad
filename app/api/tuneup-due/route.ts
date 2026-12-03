import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {loadTuneupDue} from '@/lib/tuneup-due-data';
export async function GET(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||(user.role!=='manager'&&user.role!=='admin'))return Response.json({error:'Manager or administrator access required.'},{status:403});
 const [rows,settings]=await Promise.all([
  loadTuneupDue(env.DB),
  env.DB.prepare('SELECT enabled FROM tuneup_automation_settings WHERE id=1').first<{enabled:number}>(),
 ]);
 return Response.json({rows,automaticRepairs:settings?.enabled===1},{headers:{'cache-control':'no-store'}});
}
