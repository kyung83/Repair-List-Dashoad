import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  normalizeRegion,outsideLocationLabel,customerZoneFromGeotabAddress,
} from '../lib/geotab-outside-location-format.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('off-yard city labels omit Michigan state and show other states',()=>{
  assert.equal(outsideLocationLabel({city:'Cadillac',region:'MI'}),'Cadillac');
  assert.equal(outsideLocationLabel({city:'Grand Rapids',region:'MI'}),'Grand Rapids');
  assert.equal(outsideLocationLabel({city:'Toledo',region:'OH'}),'Toledo, OH');
  assert.equal(outsideLocationLabel({city:'Chicago',region:'IL'}),'Chicago, IL');
  assert.equal(outsideLocationLabel({city:'Cleveland',region:''}),'Cleveland (state unavailable)');
  assert.equal(outsideLocationLabel({}),'');
});

test('Geotab reverse-geocoded addresses resolve state codes and full state names',()=>{
  assert.equal(normalizeRegion('','123 Main St, Clare, MI 48617, USA'),'MI');
  assert.equal(normalizeRegion('','200 Riverside Dr, Toledo, OH 43605, USA'),'OH');
  assert.equal(normalizeRegion('Ohio',''),'OH');
  assert.equal(normalizeRegion('','Chicago, Illinois 60605, USA'),'IL');
  assert.equal(normalizeRegion('Michigan',''),'MI');
  assert.equal(normalizeRegion('',''),'');
});

test('identified customer zones override city, but non-customer and Northern yards do not',()=>{
  const ids=new Set(['type-customer']);
  const yardNames=new Set(['z','new cadillac yard']);
  const yardIds=new Set(['yard-clare']);
  const address={zones:[
    {id:'yard-clare',name:'Z',zoneTypes:[{id:'type-customer'}]},
    {id:'office',name:'Northern Office',zoneTypes:[{id:'type-office'}]},
    {id:'customer-1',name:'Midwest Distribution',zoneTypes:[{id:'type-customer'}]},
  ]};
  const zone=customerZoneFromGeotabAddress(address,ids,yardNames,yardIds);
  assert.equal(zone,'Midwest Distribution');
  assert.equal(outsideLocationLabel({customerZone:zone,city:'Toledo',region:'OH'}),'Midwest Distribution');
  assert.equal(customerZoneFromGeotabAddress({
    zones:[{id:'other',name:'Weigh Station',zoneTypes:[{id:'type-other'}]}],
  },ids,yardNames,yardIds),'');
  assert.equal(customerZoneFromGeotabAddress({zones:[{name:'Z',zoneTypes:[{name:'Customer'}]}]},ids,yardNames,yardIds),'');
});

test('Repair Board uses cached labels for rows, drawer and search and no live Geotab call on GET',()=>{
  const board=read('app/repair-board/planning-center.tsx');
  const route=read('app/api/yard-status/route.ts');
  const service=read('lib/geotab-outside-yard-location.ts');
  const schedule=read('worker/index.ts');
  const migration=read('migrations/0199_geotab_outside_yard_location_labels.sql');
  assert.match(board,/outsideLocation:string/);
  assert.match(board,/const locationFor=useCallback/);
  assert.match(board,/const locationLabel=locationFor\(group.equipmentId,group.location\)/);
  assert.match(board,/locationFor\(detail.equipmentId,detail.location\)/);
  assert.match(board,/locationFor\(row.equipmentId,row.location\)/);
  assert.match(board,/if\(current\?\.positionAt\)return current.currentYard/);
  assert.match(route,/outsideLocation,outsideLocationSource/);
  assert.match(route,/gpsMatchesCached/);
  assert.match(route,/Math.abs\(Number\(row.latitude\)-Number\(row.outside_lookup_latitude\)\)<=0.008/);
  assert.doesNotMatch(route.slice(route.indexOf('export async function GET'),route.indexOf('export async function POST')),/createGeotabClient|GetAddresses|syncGeotabOutsideYardLocations\(/);
  assert.match(service,/MAX_EQUIPMENT_PER_RUN=80/);
  assert.match(service,/BATCH_SIZE=20/);
  assert.match(service,/typeName:'ZoneType'/);
  assert.match(service,/GetAddresses/);
  const rollingBlock=schedule.slice(schedule.indexOf("if (controller.cron === '*/30 * * * *')"),schedule.indexOf("if (controller.cron === '*/5 * * * *')"));
  const twoHourBlock=schedule.slice(schedule.indexOf("if (controller.cron === '0 */2 * * *')"));
  assert.match(rollingBlock,/checkBreakdownRolling/);
  assert.match(rollingBlock,/geotabLocationRefreshDue\(env,controller.cron,controller.scheduledTime\)/);
  assert.match(twoHourBlock,/geotabLocationRefreshDue\(env,controller.cron,controller.scheduledTime\)/);
  assert.match(schedule,/async function runScheduledGeotabLocations/);
  assert.ok(schedule.indexOf('feed=await syncGeotabGpsFeed(env)')<schedule.indexOf('outsideLocations=await syncGeotabOutsideYardLocations(env)'));
  assert.match(schedule,/geotabRefreshDue\(cron,scheduledTime,minutes\)/);
  assert.match(migration,/outside_city/);
  assert.match(migration,/outside_region/);
  assert.match(migration,/outside_zone_name/);
});
