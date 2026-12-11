import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const driver=readFileSync(new URL('../app/report-breakdown/driver-followup.tsx',import.meta.url),'utf8');
const server=readFileSync(new URL('../lib/breakdown-driver-receipt-server.ts',import.meta.url),'utf8');
const route=readFileSync(new URL('../app/api/breakdowns/driver/route.ts',import.meta.url),'utf8');

test('driver can upload receipts after Rolling until office closes the breakdown',()=>{
  assert.match(driver,/if\(payload\.breakdown\.closed\|\|payload\.breakdown\.status==='not_breakdown'/);
  assert.match(driver,/You can still upload a receipt here before the office closes the breakdown/);
  assert.doesNotMatch(driver,/window\.setTimeout\(\(\)=>onReportAnother\(\),650\)/);
  assert.match(driver,/type="file"/);
  assert.match(driver,/name="receiptPicker"/);
});

test('driver sees explicit separate BILL app requirement and coaching consequence',()=>{
  assert.match(driver,/ALL RECEIPTS MUST BE UPLOADED IN THE BILL APP/);
  assert.match(driver,/FAILURE TO DO SO WILL RESULT IN COACHING/);
  assert.match(driver,/It does not upload it to BILL/);
});

test('upload does not wait for receipt AI reading, and success means pages saved',()=>{
  assert.match(server,/import \{ env, waitUntil \} from 'cloudflare:workers'/);
  assert.match(server,/waitUntil\(\(async\(\)=>\{/);
  assert.match(server,/readOutsideWorkInvoice\(ai,env\.DB,files\)/);
  assert.match(route,/if\(!breakdown\.receipt\.uploaded\)/);
  const store=server.indexOf('await replaceReceiptPages(receipt.id,breakdownId,files)');
  const scheduled=server.indexOf('waitUntil((async()=>{');
  assert.ok(store>=0&&scheduled>store);
});

test('replacement images are uploaded before previous R2 objects are deleted',()=>{
  const body=server.slice(server.indexOf('async function replaceReceiptPages('),server.indexOf('async function saveReading('));
  const newImage=body.indexOf('await env.FILES.put(key,bytes');
  const commit=body.indexOf('await env.DB.batch(statements)');
  const deleteOld=body.indexOf('await env.FILES.delete(page.object_key)');
  assert.ok(newImage>=0&&commit>newImage&&deleteOld>commit);
  assert.match(body,/catch\(error\)\{\s*for\(const page of uploaded\)/);
});
