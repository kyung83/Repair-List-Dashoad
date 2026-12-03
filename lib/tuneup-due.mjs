const DAY=86400000;
export function calculateTuneupDue(rule,baseline,currentMileage,today){
 const milesRequired=rule.mileage_interval!=null,daysRequired=rule.time_interval_days!=null;
 const validNumber=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
 const parseDate=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return null;const t=Date.parse(x+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===x?t:null;};
 const date=parseDate(baseline?.service_date),now=parseDate(today);
 const validMiles=milesRequired&&validNumber(baseline?.mileage)&&validNumber(currentMileage)&&currentMileage>=baseline.mileage;
 const validDays=daysRequired&&date!==null&&now!==null&&date<=now;
 const nextMileage=validMiles?baseline.mileage+rule.mileage_interval:null;
 const nextDate=validDays?new Date(date+rule.time_interval_days*DAY).toISOString().slice(0,10):null;
 const milesRemaining=nextMileage===null?null:nextMileage-currentMileage;
 const daysRemaining=validDays?Math.round((date+rule.time_interval_days*DAY-now)/DAY):null;
 const missing=(milesRequired&&!validMiles)||(daysRequired&&!validDays);
 const due=(milesRemaining!==null&&milesRemaining<=0)||(daysRemaining!==null&&daysRemaining<=0);
 const soon=(milesRemaining!==null&&milesRemaining<=rule.warning_miles)||(daysRemaining!==null&&daysRemaining<=rule.warning_days);
 return {nextMileage,nextDate,milesRemaining,daysRemaining,missing,status:due?'Due / overdue':missing?'Needs baseline':soon?'Due soon':'Current'};
}
