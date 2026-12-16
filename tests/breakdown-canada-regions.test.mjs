import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {
 BREAKDOWN_US_STATES,BREAKDOWN_CANADIAN_PROVINCES,
 parseBreakdownRegionCode,breakdownRegionFromFormattedAddress,
 breakdownLocationLabel,isCanadianBreakdownRegion,
} from '../lib/breakdown-regions.js';
const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('all Canadian provinces and territories are selectable and validate as breakdown locations',()=>{
 assert.equal(BREAKDOWN_CANADIAN_PROVINCES.length,13);
 for(const [code,name] of BREAKDOWN_CANADIAN_PROVINCES){
   assert.equal(parseBreakdownRegionCode(code),code);
   assert.equal(parseBreakdownRegionCode(name),code);
   assert.equal(isCanadianBreakdownRegion(code),true);
 }
 assert.equal(parseBreakdownRegionCode('Québec'),'QC');
 assert.equal(parseBreakdownRegionCode('Ontario'),'ON');
 assert.equal(parseBreakdownRegionCode('Michigan'),''); // existing manual picker uses codes
 assert.equal(parseBreakdownRegionCode('MI'),'MI');
 assert.equal(parseBreakdownRegionCode('ZZ'),'');
 assert.equal(parseBreakdownRegionCode(''),'');
 assert.equal(isCanadianBreakdownRegion('MI'),false);
 assert.equal(BREAKDOWN_US_STATES.length,51);
});
test('Geotab addresses recognize Canadian regions without losing US state support',()=>{
 assert.equal(breakdownRegionFromFormattedAddress('Toronto, Ontario, Canada'),'ON');
 assert.equal(breakdownRegionFromFormattedAddress('London, ON N6A 3K7, Canada'),'ON');
 assert.equal(breakdownRegionFromFormattedAddress('Montréal, QC H3B 1X8, Canada'),'QC');
 assert.equal(breakdownRegionFromFormattedAddress('Winnipeg, Manitoba, Canada'),'MB');
 assert.equal(breakdownRegionFromFormattedAddress('Detroit, MI 48201, USA'),'MI');
 assert.equal(breakdownRegionFromFormattedAddress('Clare, MI 48617'),'MI');
 assert.equal(breakdownLocationLabel('Toronto','ON'),'Toronto, ON, Canada');
 assert.equal(breakdownLocationLabel('Clare','MI'),'Clare, MI');
});
test('Canada enabled end to end without changing breakdown stock or history schema',()=>{
 const page=read('app/report-breakdown/page.tsx');
 const geo=read('lib/breakdown-geotab-snapshot.ts');
 const logic=read('lib/roadside-breakdowns.ts');
 const route=read('app/api/breakdowns/route.ts');
 const board=read('app/breakdowns/page.tsx');
 const vendorApi=read('app/api/breakdown-service-providers/route.ts');
 assert.match(page,/optgroup label="Canada"/);
 assert.match(page,/BREAKDOWN_CANADIAN_PROVINCES\.map/);
 assert.match(geo,/parseBreakdownRegionCode\(explicit\)/);
 assert.match(geo,/breakdownRegionFromFormattedAddress\(formatted,country\)/);
 assert.match(logic,/parseBreakdownRegionCode\(input\.state\)/);
 assert.match(logic,/displayLocation=breakdownLocationLabel\(city,state\)/);
 assert.match(route,/breakdownLocationLabel\(actual\.city,actual\.state\)/);
 assert.match(board,/ZIP \/ Postal/);
 assert.match(vendorApi,/state\/province abbreviation/);
 assert.doesNotMatch(logic,/ALTER TABLE roadside_breakdowns/);
});
