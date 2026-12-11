import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
import {getGeotabRefreshPreferences,saveGeotabRefreshPreferences} from '@/lib/geotab-refresh-preferences';

async function authorize(request:Request){
  const user=await getSessionUser(env.DB,request);
  if(!user)return {error:Response.json({error:'Sign in is required.'},{status:401}),user:null};
  if(user.role!=='admin')return {error:Response.json({error:'Administrator access is required to change Geotab refresh settings.'},{status:403}),user:null};
  return {error:null,user};
}

export async function GET(request:Request){
  const auth=await authorize(request);
  if(auth.error)return auth.error;
  try{
    return Response.json(await getGeotabRefreshPreferences(env.DB),{headers:{'cache-control':'no-store'}});
  }catch(error){
    console.error(JSON.stringify({event:'geotab_refresh_preferences_get_failed',error:String(error)}));
    return Response.json({error:'Geotab refresh settings could not be loaded.'},{status:500});
  }
}

export async function POST(request:Request){
  const auth=await authorize(request);
  if(auth.error||!auth.user)return auth.error!;
  try{
    const body=await request.json().catch(()=>null) as Record<string,unknown>|null;
    if(!body||body.action!=='save')return Response.json({error:'Unknown settings action.'},{status:400});
    const result=await saveGeotabRefreshPreferences(env.DB,auth.user.id,body);
    return Response.json(result,{headers:{'cache-control':'no-store'}});
  }catch(error){
    const message=error instanceof Error?error.message:'Unable to update Geotab refresh settings.';
    if(message.startsWith('Choose '))return Response.json({error:message},{status:400});
    console.error(JSON.stringify({event:'geotab_refresh_preferences_update_failed',error:String(error)}));
    return Response.json({error:'Unable to save Geotab refresh settings.'},{status:500});
  }
}
