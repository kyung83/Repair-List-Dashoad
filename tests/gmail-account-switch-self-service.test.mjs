import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';

const src=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

function clientFixture(email='maintenance@norloworld.com'){
  const connected=[];
  const requests=[];
  let responseForUserInfo={email,email_verified:true};
  let failExistingThread=false;
  const fetch=async(url,options={})=>{
    requests.push({url:String(url),options});
    if(String(url).endsWith('/token'))return Response.json({access_token:'valid-oauth-token',refresh_token:'new-refresh-token',scope:'openid email https://www.googleapis.com/auth/gmail.send'});
    if(String(url).endsWith('/userinfo'))return Response.json(responseForUserInfo);
    if(String(url).includes('/messages/send')){
      const body=JSON.parse(options.body);
      if(failExistingThread&&body.threadId){
        return Response.json({error:{message:'Thread not found'}},{status:404});
      }
      return Response.json({id:'new-message',threadId:'new-thread'});
    }
    throw Error('Unexpected URL: '+url);
  };
  const exports={};
  const compiled=ts.transpileModule(src('lib/gmail-client.ts'),{fileName:'gmail-client.ts',
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  vm.runInNewContext(compiled.outputText,{
    exports,URL,URLSearchParams,TextEncoder,Uint8Array,ArrayBuffer,btoa,atob,Date,
    fetch,console,crypto:webcrypto,
    require(name){
      if(name==='cloudflare:workers')return{env:{DB:{}}};
      if(name==='@/lib/gmail-runtime-credentials')return{
        loadGmailOAuthClient:async()=>({clientId:'northern.apps.googleusercontent.com',clientSecret:'local-test-secret'}),
        loadGmailRuntimeCredentials:async()=>({
          clientId:'northern.apps.googleusercontent.com',clientSecret:'local-test-secret',
          refreshToken:'saved-refresh-token',connectedEmail:email,
        }),
        saveGmailConnection:async(...args)=>{connected.push(args);},
      };
      throw Error('Unexpected module: '+name);
    },
  });
  return {client:exports,requests,connected,invalidIdentity(value){responseForUserInfo=value;},breakOldThread(){failExistingThread=true;}};
}

test('OAuth lets an administrator choose a different verified Northern Google account',async()=>{
  const f=clientFixture('maintenance@norloworld.com');
  const url=new URL(await f.client.buildGmailAuthorizationUrl('random-state','https://example.com/api/admin/gmail/callback'));
  assert.equal(url.searchParams.get('prompt'),'consent select_account');
  assert.equal(url.searchParams.has('login_hint'),false);
  assert.equal(url.searchParams.get('scope'),'openid email https://www.googleapis.com/auth/gmail.send');
  const result=await f.client.completeGmailAuthorization('user-approved-code','https://example.com/api/admin/gmail/callback',9);
  assert.equal(result.email,'maintenance@norloworld.com');
  assert.equal(f.connected.length,1);
  assert.equal(f.connected[0][3],'maintenance@norloworld.com');
});

test('failed or non-Northern OAuth cannot replace the active sender',async()=>{
  const f=clientFixture();
  f.invalidIdentity({email:'outside@gmail.com',email_verified:true});
  await assert.rejects(f.client.completeGmailAuthorization('test','https://example.com/api/admin/gmail/callback',9),/verified Northern Google Workspace/);
  assert.equal(f.connected.length,0,'No new refresh token was saved');

  f.invalidIdentity({email:'maintenance@norloworld.com',email_verified:false});
  await assert.rejects(f.client.completeGmailAuthorization('test','https://example.com/api/admin/gmail/callback',9),/did not verify/);
  assert.equal(f.connected.length,0);
});

test('all outgoing email uses selected Gmail sender, not hard-coded previous mailbox',async()=>{
  const f=clientFixture('maintenance@norloworld.com');
  const result=await f.client.sendGmailRuntimeEmail({to:'breakdown@norloworld.com',subject:'Roadside update',html:'<p>Test</p>',text:'Test'});
  assert.equal(result.gmailMessageId,'new-message');
  const request=f.requests.find(r=>r.url.includes('/messages/send'));
  const body=JSON.parse(request.options.body);
  const mail=Buffer.from(body.raw,'base64url').toString('utf8');
  assert.match(mail,/From: maintenance@norloworld.com/);
  assert.match(mail,/Bcc: maintenance@norloworld.com/);
  assert.doesNotMatch(mail,/Jtomaski@norloworld.com/);
});

test('after a sender switch old Gmail thread IDs are retried once without the foreign mailbox thread',async()=>{
  const f=clientFixture('maintenance@norloworld.com');
  f.breakOldThread();
  const result=await f.client.sendGmailRuntimeEmail({
    to:'breakdown@norloworld.com',subject:'Repair ETA',html:'<p>Update</p>',text:'Update',
    gmailThreadId:'old-account-thread-id',replyToMessageId:'<old-message@norloworld.com>',
  });
  assert.equal(result.gmailThreadId,'new-thread');
  const sent=f.requests.filter(r=>r.url.includes('/messages/send'));
  assert.equal(sent.length,2);
  assert.equal(JSON.parse(sent[0].options.body).threadId,'old-account-thread-id');
  assert.equal(JSON.parse(sent[1].options.body).threadId,undefined);
});

test('sender account history is audited separately without storing secrets twice',()=>{
  const api=src('app/api/admin/gmail/route.ts');
  const creds=src('lib/gmail-runtime-credentials.ts');
  const migration=src('migrations/0201_gmail_sender_change_history.sql');
  const page=src('app/admin/gmail/page.tsx');
  assert.match(creds,/db.batch\(statements\)/);
  assert.match(creds,/if \(oldEmail !== email\)/);
  assert.match(creds,/gmail_sender_change_history/);
  assert.match(creds,/refresh_token_ciphertext/);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS gmail_sender_change_history/);
  assert.doesNotMatch(migration,/refresh_token|ciphertext|client_secret/);
  assert.match(api,/sender: credentials.connectedEmail \|\| GMAIL_BREAKDOWN_SENDER/);
  assert.match(page,/Change Google account/);
  assert.match(page,/Google account change history/);
  assert.match(page,/Advanced Google connection options/);
});
