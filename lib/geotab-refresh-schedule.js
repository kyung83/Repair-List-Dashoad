/** Pure schedule calculations used by Worker and Setup. Defaults to existing 2h. */
export const GEOTAB_REFRESH_DEFAULT_MINUTES=120;
export const GEOTAB_REFRESH_OPTIONS=[30,60,120,240,360,720];

export function validGeotabRefreshMinutes(input){
  const value=Number(input);
  return GEOTAB_REFRESH_OPTIONS.includes(value) && String(input).trim()===String(value);
}
export function normalizedGeotabRefreshMinutes(raw){
  return validGeotabRefreshMinutes(raw)?Number(raw):GEOTAB_REFRESH_DEFAULT_MINUTES;
}
export function geotabRefreshDue(cron, scheduledAt, rawMinutes){
  const minutes=normalizedGeotabRefreshMinutes(rawMinutes);
  const date=new Date(scheduledAt);
  if(!Number.isFinite(date.getTime()))return false;
  const h=date.getUTCHours(),m=date.getUTCMinutes();
  const slot=h*60+m;
  if(slot%minutes!==0)return false;
  if(cron==='0 */2 * * *')return h%2===0&&m===0;
  if(cron==='*/30 * * * *'){
    if(m!==0&&m!==30)return false;
    // A matching two-hour event handles this slot: never trigger twice.
    return !(h%2===0&&m===0);
  }
  return false;
}
export function nextGeotabRefreshAt(now,rawMinutes){
  const minutes=normalizedGeotabRefreshMinutes(rawMinutes);
  const current=new Date(now);
  if(!Number.isFinite(current.getTime()))return null;
  const epoch=current.getTime(),step=minutes*60_000;
  return new Date((Math.floor(epoch/step)+1)*step).toISOString();
}
