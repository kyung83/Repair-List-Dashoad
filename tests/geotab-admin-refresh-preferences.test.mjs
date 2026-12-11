import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  GEOTAB_REFRESH_DEFAULT_MINUTES,GEOTAB_REFRESH_OPTIONS,
  geotabRefreshDue,nextGeotabRefreshAt,normalizedGeotabRefreshMinutes,
  validGeotabRefreshMinutes,
} from '../lib/geotab-refresh-schedule.js';

const src=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const at=(day,hour,minute)=>Date.UTC(2026,11,day,hour,minute);

test('default GPS and customer-zone location interval remains two hours',()=>{
  assert.equal(GEOTAB_REFRESH_DEFAULT_MINUTES,120);
  assert.deepEqual(GEOTAB_REFRESH_OPTIONS,[30,60,120,240,360,720]);
  assert.equal(normalizedGeotabRefreshMinutes(null),120);
  assert.equal(normalizedGeotabRefreshMinutes('invalid'),120);
  assert.equal(normalizedGeotabRefreshMinutes('60'),60);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,10,0),null),true);
  assert.equal(geotabRefreshDue('*/30 * * * *',at(11,10,0),null),false);
  assert.equal(geotabRefreshDue('*/30 * * * *',at(11,10,30),null),false);
});

test('admin can use supported intervals, but bad inputs are rejected',()=>{
  for(const value of GEOTAB_REFRESH_OPTIONS){
    assert.equal(validGeotabRefreshMinutes(value),true);
    assert.equal(validGeotabRefreshMinutes(String(value)),true);
  }
  for(const value of [5,10,15,45,90,180,1440,'abc','1e2','',null,-1]){
    assert.equal(validGeotabRefreshMinutes(value),false);
  }
});

test('2-hour and 30-minute Cloudflare crons never duplicate the same GPS request',()=>{
  for(const minutes of GEOTAB_REFRESH_OPTIONS){
    const starts=[at(11,0,0),at(11,0,30),at(11,1,0),at(11,1,30),at(11,2,0),at(11,3,0),at(11,4,0),at(11,6,0),at(11,12,0)];
    for(const time of starts){
      const a=geotabRefreshDue('*/30 * * * *',time,minutes);
      const b=geotabRefreshDue('0 */2 * * *',time,minutes);
      assert.equal(a&&b,false,`Duplicate Geotab request for ${minutes} at ${new Date(time)}`);
      if(b)assert.equal(new Date(time).getUTCHours()%2,0);
    }
  }
  assert.equal(geotabRefreshDue('*/30 * * * *',at(11,1,0),60),true);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,2,0),60),true);
  assert.equal(geotabRefreshDue('*/30 * * * *',at(11,0,30),30),true);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,2,0),30),true);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,2,0),240),false);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,4,0),240),true);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,6,0),360),true);
  assert.equal(geotabRefreshDue('0 */2 * * *',at(11,12,0),720),true);
});

test('next scheduled interval is UTC-based and always in the future',()=>{
  assert.equal(nextGeotabRefreshAt(at(11,10,10),120),'2026-12-11T12:00:00.000Z');
  assert.equal(nextGeotabRefreshAt(at(11,10,10),60),'2026-12-11T11:00:00.000Z');
  assert.equal(nextGeotabRefreshAt(at(11,10,10),30),'2026-12-11T10:30:00.000Z');
  assert.equal(nextGeotabRefreshAt(at(11,10,10),240),'2026-12-11T12:00:00.000Z');
});

test('the existing breakdown, shift, DVIR and other scheduled work remains independent',()=>{
  const worker=src('worker/index.ts');
  assert.match(worker,/checkBreakdownRolling\(env,\s*controller.scheduledTime\)/);
  assert.match(worker,/processDueMaintenanceShiftSummaries\(env.DB,\s*controller.scheduledTime\)/);
  assert.match(worker,/syncGeotabDvir\(env\)/);
  assert.match(worker,/syncGeotabFleetMaster\(env\)/);
  assert.match(worker,/runTuneupAutomation\(env.DB\)/);
  assert.match(worker,/getGeotabGpsRefreshMinutes\(env.DB\)/);
  assert.match(worker,/geotabRefreshDue\(cron,scheduledTime,minutes\)/);
  assert.match(worker,/runScheduledGeotabLocations\(env,controller.scheduledTime\)/);
});

test('only admins may change the refresh interval, and changes are audited',()=>{
  const api=src('app/api/admin/geotab-refresh/route.ts');
  const settings=src('lib/geotab-refresh-preferences.ts');
  const migration=src('migrations/0200_geotab_refresh_preferences.sql');
  const setup=src('app/setup-center/page.tsx');
  const screen=src('app/admin/geotab-refresh/page.tsx');
  assert.match(api,/user.role!=='admin'/);
  assert.match(api,/saveGeotabRefreshPreferences\(env.DB,auth.user.id,body\)/);
  assert.match(settings,/geotab_refresh_preference_history/);
  assert.match(settings,/getGeotabGpsRefreshMinutes/);
  assert.match(migration,/geotab_gps_refresh_minutes','120'/);
  assert.match(setup,/Geotab Refresh Settings/);
  assert.match(screen,/Save refresh schedule/);
  assert.match(screen,/Run location refresh now/);
  assert.match(screen,/Other routines, including fleet data, DVIR and tune-up automation/);
});
