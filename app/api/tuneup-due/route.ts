import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {loadTuneupDue} from '@/lib/tuneup-due-data';
export async function GET(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||(user.role!=='manager'&&user.role!=='admin'))return Response.json({error:'Manager or administrator access required.'},{status:403});
 const rows=await loadTuneupDue(env.DB);
 return Response.json({rows,automaticRepairs:false},{headers:{'cache-control':'no-store'}});
}
