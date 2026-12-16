// Region codes used by breakdown submissions, Geotab and roadside dispatch.
// The existing roadside_breakdowns.state field stores either a US state or
// a Canadian province/territory; no legacy breakdown schema changes needed.
export const BREAKDOWN_US_STATES=Object.freeze([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC',
]);
export const BREAKDOWN_CANADIAN_PROVINCES=Object.freeze([
  ['AB','Alberta'],['BC','British Columbia'],['MB','Manitoba'],
  ['NB','New Brunswick'],['NL','Newfoundland and Labrador'],['NS','Nova Scotia'],
  ['NT','Northwest Territories'],['NU','Nunavut'],['ON','Ontario'],
  ['PE','Prince Edward Island'],['QC','Quebec'],['SK','Saskatchewan'],['YT','Yukon'],
]);
const us=new Set(BREAKDOWN_US_STATES);
const ca=new Set(BREAKDOWN_CANADIAN_PROVINCES.map(([code])=>code));
const fold=(value)=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
const provinceNames=new Map(BREAKDOWN_CANADIAN_PROVINCES.map(([code,name])=>[fold(name),code]));
provinceNames.set('NEWFOUNDLAND','NL');
provinceNames.set('P.E.I.','PE');
provinceNames.set('PEI','PE');
provinceNames.set('NWT','NT');
provinceNames.set('NEWFOUNDLAND & LABRADOR','NL');
provinceNames.set('N.L.','NL');
provinceNames.set('N.S.','NS');
provinceNames.set('YUKON TERRITORY','YT');
export function parseBreakdownRegionCode(value){
 const raw=fold(value);
 if(us.has(raw)||ca.has(raw))return raw;
 return provinceNames.get(raw)??'';
}
export function isCanadianBreakdownRegion(value){return ca.has(parseBreakdownRegionCode(value));}
export function breakdownLocationLabel(city,region){
 const code=parseBreakdownRegionCode(region)||String(region??'').trim().toUpperCase();
 return `${String(city??'').trim()}, ${code}${ca.has(code)?', Canada':''}`;
}
export function breakdownRegionFromFormattedAddress(formattedAddress,countryHint=''){
 const text=fold(formattedAddress).replace(/\s+/g,' ');
 if(!text)return '';
 const hint=fold(countryHint);
 const canadian=/(?:^|\W)(CANADA|CAN)(?:\W|$)/.test(text)||hint==='CA'||hint==='CANADA'||hint==='CAN';
 // Geotab may provide complete province names rather than two-letter codes.
 for(const [name,code] of provinceNames){
  if(new RegExp(`(?:^|[^A-Z])${name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?:[^A-Z]|$)`).test(text))return code;
 }
 const codes=canadian?[...ca,...us]:[...us,...ca];
 // Examine only the area after commas where regions normally appear.
 const area=text.split(',').slice(-3).join(' ');
 for(const code of codes){
  if(new RegExp(`(?:^|[^A-Z])${code}(?:[^A-Z]|$)`).test(area))return code;
 }
 return '';
}
