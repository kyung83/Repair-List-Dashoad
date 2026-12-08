import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
async function load(file){return import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'))).toString('base64'))}
const {createPractice}=await load('demo.ts');const {visibleJobs,elapsed,positiveQuantity,serverOrigin}=await load('model.ts');

test('technician and manager job visibility respects assignments and excludes completed work',async()=>{
  const demo=createPractice('mechanic'),shop=await demo.request('/shop');
  assert.equal(visibleJobs(shop.repairs,demo.user,'all').length,3);
  const manager=createPractice('manager'),board=await manager.request('/board');
  assert.equal(visibleJobs(board.repairs,manager.user,'all').length,4);
  assert.equal(visibleJobs(board.repairs,manager.user,'all','air leak').length,1);
});
test('practice timers switch jobs and Done working saves the practice session',async()=>{
  const demo=createPractice('mechanic');
  await demo.request('/shop',{method:'POST',body:{action:'switchRepair',repairId:'repair-3'}});
  let shop=await demo.request('/shop');assert.equal(shop.activeTimer.repairId,'repair-3');assert.equal(shop.repairs[0].status,'Assigned');
  await demo.request('/shop',{method:'POST',body:{action:'doneUnit',repairId:'repair-3'}});
  shop=await demo.request('/shop');assert.equal(shop.activeTimer,null);
});
test('wrong part creates return and replacement while stopping that job timer',async()=>{
  const demo=createPractice('manager');
  await demo.request('/parts/wrong',{method:'POST',body:{action:'wrongPart',repairId:'repair-1',partId:1}});
  const review=await demo.request('/review?repairId=repair-1'),desk=await demo.request('/parts-desk'),shop=await demo.request('/shop');
  assert.equal(review.parts.length,0);assert.match(review.unmatchedRequests[0].requestedText,/Replacement/);
  assert.equal(desk.partReturns[0].quantity,1);assert.equal(shop.activeTimer,null);assert.equal(shop.repairs[0].status,'Waiting on Part');
});
test('phone order can omit the part number and later keeps the original order time',async()=>{
  const demo=createPractice('manager');
  await demo.request('/parts-desk',{method:'POST',body:{action:'phoneOrder',requestId:10,dealerName:'Truck Dealer'}});
  let desk=await demo.request('/parts-desk');const ordered=desk.unmatchedPartRequests[0].orderedAt;assert.ok(ordered);assert.equal(desk.unmatchedPartRequests[0].dealerPartNumber,'');
  await demo.request('/parts-desk',{method:'POST',body:{action:'phoneOrder',requestId:10,dealerName:'Truck Dealer',partNumber:'BC-507'}});
  desk=await demo.request('/parts-desk');assert.equal(desk.unmatchedPartRequests[0].orderedAt,ordered);assert.equal(desk.unmatchedPartRequests[0].dealerPartNumber,'BC-507');
});
test('practice data is isolated by session and reads cannot mutate the underlying records',async()=>{
  const first=createPractice('mechanic'),second=createPractice('mechanic');const snapshot=await first.request('/shop');snapshot.repairs[0].status='Completed';
  assert.equal((await first.request('/shop')).repairs[0].status,'In Progress');
  await first.request('/parts/wrong',{method:'POST',body:{repairId:'repair-1',partId:1}});
  assert.equal((await second.request('/review?repairId=repair-1')).parts.length,1);
});
test('quantities, elapsed timers and live server origins are validated',()=>{
  assert.equal(elapsed('2026-12-08 12:00:00',Date.parse('2026-12-08T13:25:00Z')),'1:25');
  assert.equal(positiveQuantity('1.5'),1.5);assert.throws(()=>positiveQuantity('NaN'));assert.throws(()=>positiveQuantity('0'));
  assert.equal(serverOrigin('https://staff.example'),'https://staff.example');
  for(const value of ['http://staff.example','https://staff.example/other','https://user:password@staff.example','https://staff.example?token=x'])assert.throws(()=>serverOrigin(value));
});
