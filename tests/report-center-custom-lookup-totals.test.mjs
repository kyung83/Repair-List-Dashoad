import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {customLookupSummary} from '../lib/report-center-custom-summary.mjs';
const breakdown=(id,cost,hours)=>({key:'b'+id,fields:{totalCost:cost,downtimeHours:hours}});
test('custom breakdown lookup recalculates costs and known downtime after filtering',()=>{
 const rows=[breakdown(1,120,2),breakdown(2,30,null),breakdown(3,250,5)];
 const all=customLookupSummary(rows,'breakdowns');
 assert.deepEqual(all,{records:3,totalCost:400,recordedCost:3,downtimeHours:7,knownDowntime:2,missingDowntime:1});
 const filtered=customLookupSummary(rows.filter(r=>r.key!=='b3'),'breakdowns');
 assert.equal(filtered.totalCost,150);
 assert.equal(filtered.downtimeHours,2);
 assert.equal(filtered.missingDowntime,1);
 assert.equal(customLookupSummary([],'breakdowns').knownDowntime,0);
});
test('zero downtime is a recorded zero, while missing Rolling time is unknown',()=>{
 const rows=[breakdown(1,0,0),breakdown(2,0,null)];
 const totals=customLookupSummary(rows,'breakdowns');
 assert.equal(totals.knownDowntime,1);
 assert.equal(totals.missingDowntime,1);
 assert.equal(totals.downtimeHours,0);
});
test('non-breakdown comparisons show cost without inventing downtime',()=>{
 const totals=customLookupSummary([{fields:{totalCost:11.23}},{fields:{totalCost:2.75}}],'repairs');
 assert.equal(totals.totalCost,13.98);
 assert.equal(totals.knownDowntime,0);
 assert.equal(totals.missingDowntime,0);
});
test('custom workspace totals derive from its filtered matching rows, not fleet overview totals',()=>{
 const source=readFileSync(new URL('../app/reports/center/comparison-workspace.tsx',import.meta.url),'utf8');
 assert.match(source,/customLookupSummary\(rowsA,dataset\)/);
 assert.match(source,/customLookupSummary\(rowsB,dataset\)/);
 assert.match(source,/Custom lookup · filtered totals/);
 assert.match(source,/Known downtime/);
 assert.match(source,/Missing Rolling timestamps/);
});
