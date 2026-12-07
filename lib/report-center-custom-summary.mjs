// Totals for the exact records selected inside a custom comparison lookup.
// Keep missing rolling times distinct from a true zero-hour breakdown.
export function customLookupSummary(records, dataset) {
 const rows=Array.isArray(records)?records:[];
 const number=value=>typeof value==='number'&&Number.isFinite(value)?value:0;
 const cost=rows.reduce((sum,row)=>sum+number(row.fields?.totalCost),0);
 const withCost=rows.filter(row=>row.fields?.totalCost!=null && Number.isFinite(Number(row.fields.totalCost)));
 const known=dataset==='breakdowns'?rows.filter(row=>row.fields?.downtimeHours!=null&&Number.isFinite(Number(row.fields.downtimeHours))):[];
 const downtimeHours=known.reduce((sum,row)=>sum+number(row.fields.downtimeHours),0);
 return {
  records:rows.length,
  totalCost:Math.round(cost*100)/100,
  recordedCost:withCost.length,
  downtimeHours:Math.round(downtimeHours*100)/100,
  knownDowntime:known.length,
  missingDowntime:dataset==='breakdowns'?rows.length-known.length:0
 };
}
