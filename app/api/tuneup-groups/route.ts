import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {configureTuneup,loadTuneupConfiguration,TuneupConfigurationError} from '@/lib/tuneup-configuration';

async function access(request:Request){const user=await getSessionUser(env.DB,request);return user&&['manager','admin'].includes(user.role)?user:null;}
export async function GET(request:Request){
 if(!await access(request))return Response.json({error:'Manager or administrator access required.'},{status:403});
 return Response.json(await loadTuneupConfiguration(env.DB),{headers:{'cache-control':'no-store'}});
}
export async function POST(request:Request){
 const user=await access(request);if(!user)return Response.json({error:'Manager or administrator access required.'},{status:403});
 try{
  const body=await request.json() as Record<string,unknown>;
  const result=await configureTuneup(env.DB,user.id,body);
  return Response.json({ok:true,...result},{headers:{'cache-control':'no-store'}});
 }catch(error){
  return Response.json({error:error instanceof Error?error.message:'Save failed.'},{status:error instanceof TuneupConfigurationError?error.status:400,headers:{'cache-control':'no-store'}});
 }
}
