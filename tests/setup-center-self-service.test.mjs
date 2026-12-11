import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const setup=readFileSync(new URL('../app/setup-center/page.tsx',import.meta.url),'utf8');
const navigation=readFileSync(new URL('../app/navigation-config.ts',import.meta.url),'utf8');

test('one canonical link per existing configuration screen, with no duplicated editors',()=>{
  const destinations=[...setup.matchAll(/href:"([^"]+)"/g)].map(result=>result[1]);
  assert.ok(destinations.length>=28,'Existing admin and manager settings must not disappear');
  assert.equal(destinations.length,new Set(destinations).size,'One link per existing settings screen');
  const required=[
    '/pm-schedules','/maintenance-programs','/maintenance-checklists','/annual-schedules',
    '/tuneup-groups','/tuneup-due','/tuneup-automation',
    '/pm-kits','/repair-types','/indirect-labor-categories','/shop-duties',
    '/inventory','/inventory-transfer','/admin/warehouses',
    '/breakdowns/setup','/breakdown-vendors','/admin/gmail','/admin/twilio','/admin/yard-check-api',
    '/equipment','/admin/users','/admin/geotab-review/connection','/admin/geotab-refresh',
    '/invoices?view=settings','/admin/equipment-merge','/admin/history-import','/admin/go-live-cutover',
  ];
  for(const url of required) assert.ok(destinations.includes(url),'Missing existing control: '+url);
  assert.ok(!destinations.includes('/invoices?view=ready'),'Operational billing queue is not a duplicate configuration page');
});

test('searchable Setup Home keeps permissions, clear search and direct links to existing pages',()=>{
  assert.match(setup,/Setup Home/);
  assert.match(setup,/SELF-SERVICE/);
  assert.match(setup,/type="search"/);
  assert.match(setup,/value={search}/);
  assert.match(setup,/setSearch\(event.target.value\)/);
  assert.match(setup,/value={area}/);
  assert.match(setup,/words.every\(word=>text.includes\(word\)\)/);
  assert.match(setup,/link.adminOnly&&user\?\.role!=="admin"/);
  assert.match(setup,/seen.has\(link.href\)/);
  assert.match(setup,/href={link.href}/);
  assert.match(setup,/highRisk/);
  assert.match(setup,/No matching settings found/);
  assert.match(setup,/settings are saved in those original workflows/i);
});

test('dangerous admin controls are labeled; managers do not see admin-only API destinations',()=>{
  const adminUrls=['/admin/yard-check-api','/admin/geotab-refresh','/admin/twilio','/admin/users','/admin/warehouses'];
  for(const dest of adminUrls){
    const line=setup.split('\n').find(l=>l.includes('href:"'+dest+'"'));
    assert.ok(line?.includes('adminOnly:true'),dest+' should be admin only');
  }
  for(const dest of ['/admin/equipment-merge','/admin/history-import','/admin/go-live-cutover']){
    const line=setup.split('\n').find(l=>l.includes('href:"'+dest+'"'));
    assert.ok(line?.includes('highRisk:true'),dest+' should be marked advanced');
  }
  assert.match(navigation,/href: "\/admin\/yard-check-api".*roles: adminRoles/);
  assert.match(navigation,/Geotab Refresh Settings".*showInSidebar: false/);
});
