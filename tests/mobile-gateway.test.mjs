import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const source=stripTypeScriptTypes(readFileSync(new URL('../lib/mobile-gateway.ts',import.meta.url),'utf8'));
const {createMobileGateway}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const token='a'.repeat(43),user={id:2,username:'tech',displayName:'Technician',role:'mechanic',technicianId:22,dispatchAccess:false};
function fixture(overrides={}){
  const calls=[];let forwarded;
  const auth={authenticateUser:async(...args)=>{calls.push(['authenticate',...args]);return {user,blocked:false}},createSession:async()=>token,getSessionUser:async(_db,req)=>{calls.push(['session',req.headers.get('cookie')]);return user},deleteSession:async(_db,req)=>calls.push(['delete',req.headers.get('cookie')]),...overrides};
  const gateway=createMobileGateway(auth),options={db:{},enabled:true,writesEnabled:true,next:async req=>{forwarded=req;return Response.json({ok:true},{headers:{'set-cookie':'must-not-leak','cache-control':'public'}})}};
  return {calls,options,get forwarded(){return forwarded},send:(path,init={})=>gateway(new Request('https://staff.example/api/mobile/v1'+path,{...init,headers:{authorization:'Bearer '+token,...init.headers}}),options)};
}
test('mobile gateway stays disabled by default without reading sessions or touching dashboard routes',async()=>{
  const f=fixture();f.options.enabled=false;assert.equal((await f.send('/shop')).status,503);assert.equal(f.calls.length,0);assert.equal(f.forwarded,undefined);
});
test('bearer sessions replace incoming cookies and re-enter ordinary access checks',async()=>{
  const f=fixture();const response=await f.send('/review?repairId=repair-1',{headers:{cookie:'__Host-norlow_session=other-browser-session'}});
  assert.equal(response.status,200);assert.equal(f.forwarded.url,'https://staff.example/api/shop/repair-review?repairId=repair-1');
  assert.equal(f.forwarded.headers.get('cookie'),'__Host-norlow_session='+token);assert.equal(f.forwarded.headers.get('authorization'),null);
  assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('cache-control'),'no-store');
});
test('read-only trial blocks writes while allowing sessions and job reads',async()=>{
  const f=fixture();f.options.writesEnabled=false;
  assert.equal((await f.send('/shop')).status,200);
  assert.equal((await f.send('/shop',{method:'POST',body:JSON.stringify({action:'startUnit',repairId:'repair-1'})})).status,403);
  assert.equal((await f.send('/session',{method:'DELETE'})).status,200);assert.equal(f.calls.at(-1)[0],'delete');
});
test('mechanics cannot reach manager endpoints and actions stay allowlisted',async()=>{
  const f=fixture();assert.equal((await f.send('/board')).status,403);assert.equal((await f.send('/parts-desk')).status,403);
  assert.equal((await f.send('/shop',{method:'POST',body:JSON.stringify({action:'deleteAll'})})).status,403);
  assert.equal((await f.send('/admin')).status,404);assert.equal((await f.send('/shop',{method:'PUT'})).status,405);
  assert.equal((await f.send('/parts/wrong',{method:'POST',body:JSON.stringify({action:'wrongPart',repairId:'repair-1',partId:1})})).status,200);
});
test('expired and dispatch-only sessions cannot access staff data',async()=>{
  assert.equal((await fixture({getSessionUser:async()=>null}).send('/shop')).status,401);
  assert.equal((await fixture({getSessionUser:async()=>({...user,dispatchAccess:true})}).send('/shop')).status,403);
  assert.equal((await fixture().send('/shop',{headers:{authorization:'Bearer invalid'}})).status,401);
});
test('login reuses existing throttling and returns a distinct session without setting a browser cookie',async()=>{
  const f=fixture();const response=await f.send('/session',{method:'POST',headers:{'cf-connecting-ip':'192.0.2.1'},body:JSON.stringify({username:'tech',password:'test-password'})});
  assert.equal(response.status,200);const result=await response.json();assert.equal(result.token,token);assert.equal(result.expiresIn,43200);assert.equal(response.headers.get('set-cookie'),null);assert.equal(f.calls[0].at(-1),'192.0.2.1');
  const blocked=fixture({authenticateUser:async()=>({user:null,blocked:true})});const denied=await blocked.send('/session',{method:'POST',body:'{}'});assert.equal(denied.status,429);assert.equal(denied.headers.get('retry-after'),'900');
});
test('cross-site calls and unbounded request bodies are rejected',async()=>{
  const f=fixture();assert.equal((await f.send('/shop',{headers:{origin:'https://other.example'}})).status,403);
  assert.equal((await f.send('/session',{method:'POST',body:'x'.repeat(5000)})).status,413);
  assert.equal((await f.send('/shop',{method:'POST',body:'x'.repeat(17000)})).status,413);
});
test('downstream ownership failures are preserved instead of bypassed by the app',async()=>{
  const f=fixture();f.options.next=async()=>Response.json({error:'This repair is not assigned to you.'},{status:403});
  const response=await f.send('/review?repairId=repair-99');assert.equal(response.status,403);assert.match((await response.json()).error,/not assigned/);
});
