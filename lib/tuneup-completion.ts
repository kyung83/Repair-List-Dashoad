export async function prepareTuneupCompletion(db:D1Database,repairId:number,userId:number,body:Record<string,unknown>){
 const repair=await db.prepare("SELECT source FROM repairs WHERE id=?").bind(repairId).first<{source:string}>();
 if(repair?.source!=='tuneup')return;
 const link=await db.prepare("SELECT c.equipment_id,c.rule_id,a.assigned_at FROM tuneup_repair_cycles c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id JOIN tuneup_component_rules r ON r.id=c.rule_id JOIN equipment_tuneup_components a ON a.equipment_id=c.equipment_id AND a.group_id=r.group_id JOIN repair_labor_timers t ON t.repair_id=p.id AND t.user_id=? WHERE p.id=? AND lower(p.status) NOT LIKE '%complete%'").bind(userId,repairId).first<{equipment_id:number;rule_id:number;assigned_at:string}>();
 if(!link)throw Error('Tune-up assignment changed or this job is not actively being worked. Contact management.');
 const date=String(body.tuneupServiceDate??'').trim();
 const mileageText=String(body.tuneupServiceMileage??'').trim();
 const mileage=Number(mileageText);
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const parsed=Date.parse(date+'T00:00:00Z');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==date||date>today||date<'1990-01-01')throw Error('Enter the actual tune-up service date.');
 if(!/^\d+$/.test(mileageText)||!Number.isSafeInteger(mileage)||mileage<0)throw Error('Enter actual tune-up service mileage as a whole number.');
 await db.prepare("INSERT INTO tuneup_completion_intents(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(repair_id) DO UPDATE SET equipment_id=excluded.equipment_id,rule_id=excluded.rule_id,assignment_at=excluded.assignment_at,service_date=excluded.service_date,mileage=excluded.mileage,completed_by=excluded.completed_by").bind(repairId,link.equipment_id,link.rule_id,link.assigned_at,date,mileage,userId).run();
}
