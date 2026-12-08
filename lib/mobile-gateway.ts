import type {AppUser} from './auth';

type Auth={
  authenticateUser:(db:D1Database,login:unknown,password:unknown,ip?:string)=>Promise<{user:AppUser|null;blocked:boolean}>;
  createSession:(db:D1Database,userId:number)=>Promise<string>;
  getSessionUser:(db:D1Database,request:Request)=>Promise<AppUser|null>;
  deleteSession:(db:D1Database,request:Request)=>Promise<void>;
};
type Route={path:string;methods:string[];manager?:boolean;actions?:string[]};
const routes:Record<string,Route>={
  '/shop':{path:'/api/shop',methods:['GET','POST'],actions:['startUnit','switchRepair','repairOutcome','doneUnit','usePart','useReservedPart']},
  '/review':{path:'/api/shop/repair-review',methods:['GET']},
  '/notes':{path:'/api/shop/found-repair',methods:['GET','POST'],actions:['note']},
  '/parts/request':{path:'/api/shop/unmatched-part',methods:['POST']},
  '/parts/wrong':{path:'/api/shop/remove-applied-part',methods:['POST'],actions:['wrongPart']},
  '/photos':{path:'/api/shop/repair-photos',methods:['GET','POST']},
  '/board':{path:'/api/repair-board',methods:['GET','POST'],manager:true,actions:['assignTechnician','setPriority']},
  '/parts-desk':{path:'/api/parts-desk',methods:['GET','POST'],manager:true,actions:['phoneOrder','updateReturn','handleUnmatched']},
};
const fail=(error:string,status:number)=>Response.json({error},{status,headers:{'cache-control':'no-store'}});
const publicUser=(user:AppUser)=>({id:user.id,username:user.username,displayName:user.displayName,role:user.role,technicianId:user.technicianId});

async function limitedBody(request:Request,limit:number):Promise<ArrayBuffer|null>{
  if(Number(request.headers.get('content-length')??0)>limit)return null;
  const reader=request.body?.getReader();if(!reader)return new ArrayBuffer(0);
  const chunks:Uint8Array[]=[];let size=0;
  for(;;){const result=await reader.read();if(result.done)break;size+=result.value.byteLength;
    if(size>limit){await reader.cancel();return null}chunks.push(result.value)}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}return bytes.buffer;
}

export function createMobileGateway(auth:Auth){
  return async function handleMobileRequest(request:Request,options:{db:D1Database;enabled:boolean;writesEnabled:boolean;next:(request:Request)=>Promise<Response>}):Promise<Response>{
    if(!options.enabled)return fail('Staff app testing has not been enabled on this server.',503);
    const url=new URL(request.url),path=url.pathname.slice('/api/mobile/v1'.length),method=request.method.toUpperCase();
    if(request.headers.has('origin'))return fail('Use the installed staff app for this endpoint.',403);
    if(url.protocol!=='https:')return fail('A secure server connection is required.',400);
    try{
      if(path==='/session'&&method==='POST'){
        const bytes=await limitedBody(request,4096);if(!bytes)return fail('Sign-in request is too large.',413);
        const body=JSON.parse(new TextDecoder().decode(bytes)) as Record<string,unknown>;
        const result=await auth.authenticateUser(options.db,body.username,body.password,request.headers.get('cf-connecting-ip')??'');
        if(result.blocked)return new Response(JSON.stringify({error:'Too many sign-in attempts. Try again in 15 minutes.'}),{status:429,headers:{'content-type':'application/json','retry-after':'900','cache-control':'no-store'}});
        if(!result.user)return fail('Username or password is incorrect.',401);
        if(!['mechanic','manager','admin'].includes(result.user.role)||result.user.dispatchAccess)return fail('A technician or manager account is required.',403);
        const token=await auth.createSession(options.db,result.user.id);
        return Response.json({ok:true,token,user:publicUser(result.user),expiresIn:43200,writesEnabled:options.writesEnabled},{headers:{'cache-control':'no-store'}});
      }
      const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
      if(!token)return fail('Sign in to the staff app.',401);
      const headers=new Headers(request.headers);
      headers.delete('authorization');headers.delete('cookie');headers.delete('host');headers.delete('content-length');
      headers.set('cookie',`__Host-norlow_session=${token}`);
      const sessionRequest=new Request(request.url,{headers});
      const user=await auth.getSessionUser(options.db,sessionRequest);
      if(!user)return fail('Your session expired. Sign in again.',401);
      if(!['mechanic','manager','admin'].includes(user.role)||user.dispatchAccess)return fail('A technician or manager account is required.',403);
      if(path==='/session'){
        if(method==='GET')return Response.json({ok:true,user:publicUser(user),writesEnabled:options.writesEnabled},{headers:{'cache-control':'no-store'}});
        if(method==='DELETE'){await auth.deleteSession(options.db,sessionRequest);return Response.json({ok:true},{headers:{'cache-control':'no-store'}})}
        return fail('Method not allowed.',405);
      }
      const route=routes[path];
      const photoPath=method==='GET'&&/^\/photo\/[A-Za-z0-9_./%-]+$/.test(path)&&!decodeURIComponent(path).split('/').some(segment=>segment==='..');
      if(!route&&!photoPath)return fail('Mobile endpoint was not found.',404);
      if(route&&!route.methods.includes(method))return fail('Method not allowed.',405);
      if(route?.manager&&user.role!=='manager'&&user.role!=='admin')return fail('Manager access is required.',403);
      if(method!=='GET'&&!options.writesEnabled)return fail('This staff trial is read-only. Continue making changes in the dashboard.',403);
      let bodyBytes:ArrayBuffer|undefined;
      if(method==='POST'){
        const isPhoto=path==='/photos';
        const bytes=await limitedBody(request,isPhoto?10*1024*1024:16384);if(!bytes)return fail('App request is too large.',413);bodyBytes=bytes;
        if(isPhoto){if(url.searchParams.get('raw')!=='1')return fail('Use a raw photo upload.',400)}
        else{
          const body=JSON.parse(new TextDecoder().decode(bytes)) as Record<string,unknown>;
          if(route?.actions&&!route.actions.includes(String(body.action??'')))return fail('This action is not available in the staff app.',403);
        }
      }
      const target=new URL(request.url);target.pathname=route?.path??'/api/photos/'+path.slice('/photo/'.length);
      const forwarded=new Request(target,{method,headers,body:bodyBytes});
      // Re-enter the normal Worker so its role, ownership, labor and completion checks still run.
      const response=await options.next(forwarded);
      const responseHeaders=new Headers(response.headers);responseHeaders.delete('set-cookie');responseHeaders.set('cache-control','no-store');
      return new Response(response.body,{status:response.status,headers:responseHeaders});
    }catch{
      return fail('The staff app request could not be completed. Refresh and try again.',400);
    }
  };
}
