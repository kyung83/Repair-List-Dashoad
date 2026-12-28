import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {code39Bars,partBarcodeValue,decodePartBarcode,resolvePartBarcode} from '../lib/part-barcode.js';

const src=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const parts=[
 {id:11,partNumber:'START-BATT',description:'Starting battery',crossReferences:['VND-123','0123456789012']},
 {id:43,partNumber:'OIL-FILTER',description:'Engine oil filter',crossReferences:['OF-1987']},
 {id:97,partNumber:'BELT-B',description:'Serpentine belt',crossReferences:[]},
];

test('stable printable barcodes key to permanent catalog IDs, not vendor numbers',()=>{
 assert.equal(partBarcodeValue(11),'NL-P-11');
 assert.equal(partBarcodeValue(43),'NL-P-43');
 assert.equal(decodePartBarcode('NL-P-43'),43);
 assert.equal(decodePartBarcode('*NL-P-43*'),43);
 assert.equal(decodePartBarcode('NL-P-0'),null);
 assert.equal(decodePartBarcode('VND-123'),null);
 assert.throws(()=>partBarcodeValue(-1));
 assert.throws(()=>partBarcodeValue('garbage'));
});

test('Code 39 symbols contain exactly 5 bars per char, quiet zones and proper start-stop framing',()=>{
 const code='NL-P-11';
 const result=code39Bars(code);
 assert.equal(result.bars.length,(code.length+2)*5);
 assert.ok(result.width>80);
 assert.equal(result.bars[0].x,12);
 assert.ok(result.bars.every(bar=>bar.width===1||bar.width===2.5));
 assert.ok(result.bars.every((bar,index)=>index===0||bar.x>=result.bars[index-1].x+result.bars[index-1].width));
 assert.ok(result.width>result.bars.at(-1).x+result.bars.at(-1).width);
 assert.throws(()=>code39Bars('*invalid*'));
 assert.throws(()=>code39Bars('ABC@'));
});

test('scan existing part numbers, manufacturer/UPC cross references, or internal Northern labels',()=>{
 assert.equal(resolvePartBarcode(parts,'NL-P-43').part.id,43);
 assert.equal(resolvePartBarcode(parts,'OIL-FILTER').part.id,43);
 assert.equal(resolvePartBarcode(parts,'OF1987').part.id,43);
 assert.equal(resolvePartBarcode(parts,'vnd 123').part.id,11);
 assert.equal(resolvePartBarcode(parts,'0123456789012').part.id,11);
 assert.match(resolvePartBarcode(parts,'no-such-part').error,/No active inventory part matches/);
 assert.match(resolvePartBarcode(parts,'NL-P-404').error,/No active inventory part matches/);
 assert.match(resolvePartBarcode([...parts,{id:100,partNumber:'VND123',description:'Wrong duplicate',crossReferences:[]}],'VND-123').error,/More than one/);
});

test('Inventory uses its existing catalog and supports single, bulk, thermal and sheet labels',()=>{
 const inv=src('app/inventory/page.tsx');
 const labels=src('app/inventory/labels/page.tsx');
 const setup=src('app/setup-center/page.tsx');
 const api=src('app/api/inventory/route.ts');
 assert.match(inv,/Print Barcode Labels/);
 assert.match(inv,/Print Label/);
 assert.match(labels,/\/api\/inventory\?status=active/);
 assert.match(labels,/warehouseStatuses/);
 assert.match(labels,/partBarcodeValue\(part\.id\)/);
 assert.match(labels,/code39Bars/);
 assert.match(labels,/Select matching/);
 assert.match(labels,/thermal-small/);
 assert.match(labels,/thermal-large/);
 assert.match(labels,/30 labels/);
 assert.match(labels,/includeBin/);
 assert.match(labels,/localStorage\.setItem/);
 assert.match(setup,/href:"\/inventory\/labels"/);
 assert.match(api,/getInventoryData\(env\.DB,status\)/);
 assert.doesNotMatch(labels,/fetch\(["']\/api\/inventory["'],\{method:"POST"/);
});

test('iPhone camera scanning falls back to a bundled decoder and never posts inventory during scanning',()=>{
 const scanner=src('app/shop/part-barcode-scanner.tsx');
 const pkg=JSON.parse(src('package.json'));
 const lock=JSON.parse(src('package-lock.json'));
 assert.match(scanner,/import\("@zxing\/browser"\)/);
 assert.match(scanner,/import\("@zxing\/library"\)/);
 assert.match(scanner,/decodeFromStream/);
 assert.match(scanner,/BarcodeFormat\.CODE_39/);
 assert.match(scanner,/playsInline muted autoPlay/);
 assert.match(scanner,/sessionRef\.current/);
 assert.match(scanner,/scanRef\.current\(value\)/);
 assert.doesNotMatch(scanner,/fetch\(["']\/api\/shop/);
 assert.equal(pkg.dependencies['@zxing/browser'],'0.1.5');
 assert.equal(pkg.dependencies['@zxing/library'],'0.21.3');
 assert.equal(lock.packages[''].dependencies['@zxing/browser'],'0.1.5');
 assert.equal(lock.packages['node_modules/@zxing/library'].version,'0.21.3');
});

test('camera scanner prioritizes Northern labels with fast retries while retaining vendor barcode formats',()=>{
 const scanner=src('app/shop/part-barcode-scanner.tsx');
 assert.match(scanner,/delayBetweenScanAttempts:100/);
 assert.match(scanner,/width:\{ideal:960\},height:\{ideal:540\}/);
 assert.match(scanner,/quickHints=makeHints\(\[BarcodeFormat\.CODE_39,BarcodeFormat\.CODE_128\]\)/);
 assert.match(scanner,/reader\.setHints\(misses%4===3\?allHints:quickHints\)/);
 for(const format of ['CODE_39','CODE_128','EAN_13','EAN_8','UPC_A','UPC_E','QR_CODE'])
  assert.match(scanner,new RegExp('BarcodeFormat\\.'+format));
 assert.match(scanner,/sessionRef\.current!==session/);
 assert.match(scanner,/completeScan\(result\.getText\(\)\)/);
 assert.doesNotMatch(scanner,/fetch\(["']\/api\/shop/);
});

test('technician scan finds, verifies and then uses the existing stock deduction, shortage and audit path',()=>{
 const scanner=src('app/shop/part-barcode-scanner.tsx');
 const technician=src('app/shop/technician-repair-tools-v2.tsx');
 const shop=src('app/api/shop/route.ts');
 assert.match(scanner,/BarcodeDetector/);
 assert.match(scanner,/getUserMedia/);
 assert.match(scanner,/getTracks\(\)\.forEach\(track=>track\.stop\(\)\)/);
 assert.match(scanner,/Bluetooth\/USB scanner/);
 assert.match(scanner,/scanning finds the part/i);
 assert.match(technician,/PartBarcodeScanner/);
 assert.match(technician,/resolvePartBarcode\(parts,code\)/);
 assert.match(technician,/Check the quantity and tap Apply Part or Request Part/);
 assert.match(technician,/action:"usePart"/);
 assert.match(technician,/const selectedWarehouse=\(selectedPart\?\.warehouseStocks\?\?\[\]\)\.find\(stock=>stock\.warehouseCode===effectiveWarehouseCode\)/);
 assert.match(shop,/assignedPartWarehouse\(user\)/);
 assert.match(shop,/applyPartToRepair\(env\.DB/);
 assert.match(shop,/requestPartDerived\(env\.DB/);
 assert.doesNotMatch(scanner,/\/api\/shop/);
});

test('one lookup field serves typed searches and keyboard scanners alongside the camera',()=>{
 const scanner=src('app/shop/part-barcode-scanner.tsx');
 const technician=src('app/shop/technician-repair-tools-v2.tsx');
 assert.doesNotMatch(scanner,/<input|Find part|setEntry/);
 assert.match(scanner,/Use camera/);
 assert.equal(technician.match(/aria-label="Part lookup"/g)?.length,1);
 assert.match(technician,/event.key!=="Enter"[\s\S]*?scannedPart\(code\)/);
});
