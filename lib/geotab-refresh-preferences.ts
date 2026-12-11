import {
  GEOTAB_REFRESH_DEFAULT_MINUTES,
  GEOTAB_REFRESH_OPTIONS,
  normalizedGeotabRefreshMinutes,
  validGeotabRefreshMinutes,
  nextGeotabRefreshAt,
} from './geotab-refresh-schedule.js';

type SettingRow={value:string;updated_at:string};
type HistoryRow={id:number;previous_minutes:number;new_minutes:number;changed_at:string;reason:string;changed_by_user_id:number|null;changed_by_name:string|null};
const KEY='geotab_gps_refresh_minutes';

export async function getGeotabGpsRefreshMinutes(db:D1Database){
  const row=await db.prepare('SELECT value FROM app_settings WHERE key=?').bind(KEY).first<{value:string}>();
  return normalizedGeotabRefreshMinutes(row?.value??String(GEOTAB_REFRESH_DEFAULT_MINUTES));
}

export async function getGeotabRefreshPreferences(db:D1Database){
  const [setting,history]=await Promise.all([
    db.prepare('SELECT value,updated_at FROM app_settings WHERE key=?')
      .bind(KEY).first<SettingRow>(),
    db.prepare(`
      SELECT h.id,h.previous_minutes,h.new_minutes,h.changed_at,h.reason,h.changed_by_user_id,
             u.display_name AS changed_by_name
      FROM geotab_refresh_preference_history h
      LEFT JOIN app_users u ON u.id=h.changed_by_user_id
      ORDER BY h.id DESC LIMIT 15
    `).all<HistoryRow>(),
  ]);
  const minutes=normalizedGeotabRefreshMinutes(setting?.value??String(GEOTAB_REFRESH_DEFAULT_MINUTES));
  return {
    minutes,options:GEOTAB_REFRESH_OPTIONS,defaultMinutes:GEOTAB_REFRESH_DEFAULT_MINUTES,
    nextRefreshAt:nextGeotabRefreshAt(Date.now(),minutes),updatedAt:setting?.updated_at??'',
    history:history.results.map(h=>({
      id:h.id,previousMinutes:h.previous_minutes,newMinutes:h.new_minutes,
      changedAt:h.changed_at,changedBy:h.changed_by_name||'Former administrator',reason:h.reason,
    })),
  };
}

export async function saveGeotabRefreshPreferences(db:D1Database,actorUserId:number,input:Record<string,unknown>){
  if(!validGeotabRefreshMinutes(input.minutes)){
    throw new Error('Choose 30 minutes, 1 hour, 2 hours, 4 hours, 6 hours or 12 hours.');
  }
  const minutes=Number(input.minutes);
  const reason=String(input.reason??'').trim().slice(0,250);
  const previous=await getGeotabGpsRefreshMinutes(db);
  if(previous===minutes)return {ok:true,changed:false,...await getGeotabRefreshPreferences(db)};
  await db.batch([
    db.prepare(`
      INSERT INTO app_settings(key,value,updated_at)
      VALUES(?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP
    `).bind(KEY,String(minutes)),
    db.prepare(`
      INSERT INTO geotab_refresh_preference_history
        (previous_minutes,new_minutes,changed_by_user_id,reason)
      VALUES(?,?,?,?)
    `).bind(previous,minutes,actorUserId,reason),
  ]);
  return {ok:true,changed:true,...await getGeotabRefreshPreferences(db)};
}
