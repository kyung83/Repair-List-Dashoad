import {
  createGeotabClient, geotabArray, geotabGet, geotabObjectId,
  geotabText, type GeotabClientEnv, type GeotabJsonRecord,
} from './geotab-client';
import { YARD_DEFINITIONS } from './yards';
import {
  normalizeRegion, customerZoneFromGeotabAddress,
} from './geotab-outside-location-format.js';

type Env=GeotabClientEnv & {DB:D1Database};
type LocationRow={
  equipment_id:number;geotab_device_id:string;latitude:number;longitude:number;
};
const MAX_EQUIPMENT_PER_RUN=80;
const BATCH_SIZE=20;

/**
 * Bounded GPS-to-customer/city display-cache update.
 * Runs at most every 30 minutes via existing scheduled maintenance job and on
 * manager-requested Geotab refresh. NOT called when the Repair Board loads.
 * Never modifies the Geotab yard, GPS positions, or technician assignments.
 */
export async function syncGeotabOutsideYardLocations(env:Env){
  const candidates=await env.DB.prepare(`
    SELECT s.equipment_id,s.geotab_device_id,s.latitude,s.longitude
    FROM geotab_unit_state s
    JOIN equipment e ON e.id=s.equipment_id
    WHERE e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL
      AND COALESCE(s.yard,'')=''
      AND s.latitude BETWEEN -90 AND 90 AND s.longitude BETWEEN -180 AND 180
      AND NOT (s.latitude=0 AND s.longitude=0)
      AND (
        s.outside_location_checked_at IS NULL
        OR s.outside_lookup_latitude IS NULL OR s.outside_lookup_longitude IS NULL
        OR ABS(s.latitude-s.outside_lookup_latitude)>0.008
        OR ABS(s.longitude-s.outside_lookup_longitude)>0.008
        OR (
          COALESCE(s.outside_zone_name,'')='' AND COALESCE(s.outside_city,'')=''
          AND s.outside_location_checked_at < datetime('now','-1 day')
        )
      )
    ORDER BY
      CASE WHEN EXISTS(
        SELECT 1 FROM repairs r WHERE r.equipment_id=s.equipment_id
          AND LOWER(COALESCE(r.status,'')) NOT LIKE 'completed%'
      ) OR EXISTS(
        SELECT 1 FROM dvir_defects defect
        WHERE defect.asset_unit=e.unit AND defect.repaired=0 AND COALESCE(defect.local_repaired,0)=0
      ) THEN 0 ELSE 1 END,
      COALESCE(s.outside_location_checked_at,'') ASC,
      s.gps_observed_at DESC
    LIMIT ?
  `).bind(MAX_EQUIPMENT_PER_RUN).all<LocationRow>();
  if(!candidates.results.length)return {processed:0,located:0,customerZones:0,remaining:0};

  // Only one shared Geotab service-account session is used. Credentials
  // are never handled in the client browser or sent to the Repair Board.
  const client=await createGeotabClient(env);
  const yardNames=new Set(YARD_DEFINITIONS.map(yard=>yard.zoneName.toLowerCase()));
  const yardRows=await env.DB.prepare('SELECT geotab_zone_id FROM geotab_yard_zones WHERE geotab_zone_id IS NOT NULL')
    .all<{geotab_zone_id:string}>();
  const yardIds=new Set(yardRows.results.map(row=>row.geotab_zone_id));
  const customerTypeIds=new Set<string>();
  try{
    const zoneTypes=await client.call<GeotabJsonRecord[]>('Get',{typeName:'ZoneType'});
    for(const type of zoneTypes){
      if(geotabText(geotabGet(type,'name','Name')).trim().toLowerCase()==='customer'){
        const id=geotabObjectId(type);
        if(id)customerTypeIds.add(id);
      }
    }
  }catch(error){
    console.warn(JSON.stringify({event:'geotab_outside_location_zone_types_unavailable',error:String(error)}));
  }

  let processed=0,located=0,customerZones=0;
  for(let start=0;start<candidates.results.length;start+=BATCH_SIZE){
    const batch=candidates.results.slice(start,start+BATCH_SIZE);
    // GetAddresses supports a list of coordinates and includes matching zones.
    const addresses=geotabArray(await client.call<unknown>('GetAddresses',{
      coordinates:batch.map(row=>({x:Number(row.longitude),y:Number(row.latitude)})),
      movingAddresses:false,
    }));
    if(addresses.length!==batch.length)throw new Error(
      `Geotab GetAddresses returned ${addresses.length} addresses for ${batch.length} GPS positions; no incorrect locations were saved.`
    );
    const statements=batch.map((row,index)=>{
      const address=addresses[index];
      const customerZone=customerZoneFromGeotabAddress(address,customerTypeIds,yardNames,yardIds);
      const city=(geotabText(geotabGet(address,'otherCity','OtherCity')).trim() || geotabText(geotabGet(address,'city','City')).trim()).slice(0,110);
      const region=normalizeRegion(geotabGet(address,'state','State','province','Province'),
        geotabText(geotabGet(address,'formattedAddress','FormattedAddress')));
      processed++;
      if(customerZone)customerZones++;
      if(customerZone||city)located++;
      return env.DB.prepare(`
        UPDATE geotab_unit_state
        SET outside_zone_name=?,outside_city=?,outside_region=?,
            outside_lookup_latitude=?,outside_lookup_longitude=?,
            outside_location_checked_at=CURRENT_TIMESTAMP
        WHERE equipment_id=? AND geotab_device_id=? AND COALESCE(yard,'')=''
      `).bind(customerZone,city,region,row.latitude,row.longitude,row.equipment_id,row.geotab_device_id);
    });
    await env.DB.batch(statements);
  }
  return {processed,located,customerZones,remaining:Math.max(0,candidates.results.length-processed)};
}
