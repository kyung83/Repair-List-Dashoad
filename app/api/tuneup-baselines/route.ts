import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {saveTuneupBaseline,TuneupConfigurationError} from '@/lib/tuneup-configuration';

export async function POST(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||!['manager','admin'].includes(user.role))return Response.json({error:'Manager or administrator access required.'},{status:403});
 try{
  const result=await saveTuneupBaseline(env.DB,user.id,await request.json() as Record<string,unknown>);
  return Response.json({ok:true,...result},{headers:{'cache-control':'no-store'}});
 }catch(error){
  return Response.json({error:error instanceof Error?error.message:'Baseline save failed.'},{status:error instanceof TuneupConfigurationError?error.status:400,headers:{'cache-control':'no-store'}});
 }
}
