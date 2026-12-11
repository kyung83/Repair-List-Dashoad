import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read=(path)=>readFile(new URL(`../${path}`,import.meta.url),'utf8');

test('driver receipt keeps the native picker and prepares oversized phone images before upload',async()=>{
  const source=await read('app/report-breakdown/driver-followup.tsx');
  assert.match(source,/type="file"/);
  assert.match(source,/accept="image\/\*"/);
  assert.match(source,/prepareReceiptFiles\(files\)/);
  assert.match(source,/document\.createElement\('canvas'\)/);
  assert.match(source,/new Image\(\)/);
  assert.match(source,/RECEIPT_TARGET_BYTES=6\*1024\*1024/);
  assert.match(source,/RECEIPT_MAX_SIDE=2400/);
  assert.match(source,/new File\(\[output\],receiptJpegName\(file\.name,index\)/);
  assert.match(source,/form\.append\('receipt',file,file\.name\)/);
  assert.doesNotMatch(source,/showPicker/);
  assert.doesNotMatch(source,/DataTransfer/);
  assert.doesNotMatch(source,/input\.files\s*=/);
});

test('receipt upload stores phone pictures without waiting for or invoking OCR',async()=>{
  const source=await read('lib/breakdown-driver-receipt-server.ts');
  const saveIndex=source.indexOf('await replaceReceiptPages(receipt.id,breakdownId,files)');
  assert.ok(saveIndex>=0,'receipt pages should be saved');
  assert.doesNotMatch(source,/readOutsideWorkInvoice/);
  assert.doesNotMatch(source,/waitUntil/);
  assert.match(source,/RECEIPT_MAX_PAGES=3/);
  assert.match(source,/RECEIPT_UPLOAD_MAX_FILE_BYTES=35\*1024\*1024/);
  assert.match(source,/RECEIPT_UPLOAD_MAX_TOTAL_BYTES=85\*1024\*1024/);
  assert.match(source,/ai_status='manual_review'/);
  assert.match(source,/image\/heic/);
  assert.match(source,/image\/heif/);
});

test('public driver receipt POST uses the server-side uploader',async()=>{
  const route=await read('app/api/breakdowns/driver/route.ts');
  assert.match(route,/uploadAndReadDriverBreakdownReceipt/);
  assert.doesNotMatch(route,/uploadDriverBreakdownReceipt\(/);
});

test('driver upload success requires an actual saved receipt page',async()=>{
  const route=await read('app/api/breakdowns/driver/route.ts');
  assert.match(route,/receipt_page_count/);
  assert.match(route,/roadside_breakdown_receipt_pages/);
  assert.match(route,/uploaded:Number\(dispatch\?\.receipt_page_count\|\|0\)>0/);
  assert.match(route,/if\(!breakdown\.receipt\.uploaded\)/);
  assert.match(route,/Receipt could not be verified after upload/);
});

test('office receipt view continues checking for photos after Rolling',async()=>{
  const page=await read('app/breakdowns/driver-receipt-review.tsx');
  assert.match(page,/window\.setInterval\(tick,10000\)/);
  assert.match(page,/document\.visibilityState==='visible'/);
  assert.doesNotMatch(page,/if\(rolling\)return;/);
  assert.match(page,/Receipt picture received/);
  assert.match(page,/receiptRecord&&receiptRecord\.pages\.length>0/);
  assert.match(page,/no saved receipt image is attached to this breakdown/);
});
