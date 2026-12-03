import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
export async function GET(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||!['mechanic','manager','admin'].includes(user.role))return Response.json({error:'Technician access required.'},{status:403});
 const raw=new URL(request.url).searchParams.get('repairId')??'';
 const id=Number(raw.replace(/^repair-/, ''));
 if(!Number.isSafeInteger(id)||id<=0)return Response.json({error:'Invalid repair.'},{status:400});
 const repair=await env.DB.prepare("SELECT r.source FROM repairs r JOIN repair_labor_timers t ON t.repair_id=r.id AND t.user_id=? WHERE r.id=?").bind(user.id,id).first<{source:string}>();
 if(!repair)return Response.json({error:'Repair is not actively being worked.'},{status:400});
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 return Response.json({required:repair.source==='tuneup',today},{headers:{'cache-control':'no-store'}});
}
