/** Location display is independent of yard assignment. Never promote a
 * customer zone to an operational Northern yard. */
const STATES = Object.fromEntries([
  ['Alabama','AL'],['Alaska','AK'],['Arizona','AZ'],['Arkansas','AR'],['California','CA'],
  ['Colorado','CO'],['Connecticut','CT'],['Delaware','DE'],['District of Columbia','DC'],
  ['Florida','FL'],['Georgia','GA'],['Hawaii','HI'],['Idaho','ID'],['Illinois','IL'],
  ['Indiana','IN'],['Iowa','IA'],['Kansas','KS'],['Kentucky','KY'],['Louisiana','LA'],
  ['Maine','ME'],['Maryland','MD'],['Massachusetts','MA'],['Michigan','MI'],
  ['Minnesota','MN'],['Mississippi','MS'],['Missouri','MO'],['Montana','MT'],
  ['Nebraska','NE'],['Nevada','NV'],['New Hampshire','NH'],['New Jersey','NJ'],
  ['New Mexico','NM'],['New York','NY'],['North Carolina','NC'],['North Dakota','ND'],
  ['Ohio','OH'],['Oklahoma','OK'],['Oregon','OR'],['Pennsylvania','PA'],['Rhode Island','RI'],
  ['South Carolina','SC'],['South Dakota','SD'],['Tennessee','TN'],['Texas','TX'],
  ['Utah','UT'],['Vermont','VT'],['Virginia','VA'],['Washington','WA'],
  ['West Virginia','WV'],['Wisconsin','WI'],['Wyoming','WY'],
  ['Ontario','ON'],['Quebec','QC'],['Alberta','AB'],['British Columbia','BC'],
].map(([name,code])=>[name.toLowerCase(),code]));
const CODES=new Set(Object.values(STATES));
const text=value=>String(value??'').trim();

export function normalizeRegion(raw,formatted='') {
  const explicit=text(raw);
  if(CODES.has(explicit.toUpperCase()))return explicit.toUpperCase();
  const byName=STATES[explicit.toLowerCase()];
  if(byName)return byName;
  const address=text(formatted);
  // The region follows a comma in standard Geotab formatted addresses.
  const abbrev=address.match(/,\s*([A-Z]{2})(?:\s+\d{4,6}(?:-\d{4})?|\s*,|\s*$)/i);
  if(abbrev&&CODES.has(abbrev[1].toUpperCase()))return abbrev[1].toUpperCase();
  for(const [name,code] of Object.entries(STATES)){
    if(new RegExp('(?:^|,\\s*)'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:\\s|,|$)','i').test(address))return code;
  }
  return '';
}

export function outsideLocationLabel({customerZone='',city='',region=''}={}) {
  const zone=text(customerZone);
  if(zone)return zone;
  const place=text(city),state=text(region).toUpperCase();
  if(!place)return '';
  if(state==='MI')return place;
  return state?place+', '+state:place+' (state unavailable)';
}

export function customerZoneFromGeotabAddress(address, customerTypeIds, excludedYardNames, excludedYardIds){
  const zones=Array.isArray(address?.zones)?address.zones:[];
  for(const zone of zones){
    const name=text(zone?.name||zone?.Name);
    const id=text(zone?.id||zone?.Id);
    if(!name||excludedYardNames.has(name.toLowerCase())||excludedYardIds.has(id))continue;
    const types=Array.isArray(zone?.zoneTypes)?zone.zoneTypes:Array.isArray(zone?.ZoneTypes)?zone.ZoneTypes:[];
    const customer=types.some(type=>{
      const typeId=text(type?.id||type?.Id);
      const typeName=text(type?.name||type?.Name);
      return typeName.toLowerCase()==='customer'||customerTypeIds.has(typeId);
    });
    if(customer)return name;
  }
  return '';
}
