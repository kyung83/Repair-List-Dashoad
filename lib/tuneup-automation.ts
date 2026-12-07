import {loadTuneupDue} from './tuneup-due-data';
import {
 createTuneupWorkOrderResult,findTuneupWorkCoverage,loadTuneupWorkCoverage,
 TuneupScheduleChangedError,type TuneupRow
} from './tuneup-create-work-order';

export function scheduleSignature(row:TuneupRow) {
 const signature=[row.assigned_at,row.mileage_interval,row.time_interval_days,
  row.warning_miles,row.warning_days,row.override_reason,row.item_name,row.group_name];
 if(row.verifiedBaselineVersion!=null)signature.push('verified-baseline',row.verifiedBaselineVersion);
 return JSON.stringify(signature);
}

export async function previewTuneupAutomation(db:D1Database) {
 const [settings,approvals,rows,coverage]=await Promise.all([
  db.prepare('SELECT enabled FROM tuneup_automation_settings WHERE id=1').first<{enabled:number}>(),
  db.prepare('SELECT equipment_id,rule_id,signature,approved_by FROM tuneup_automation_approvals')
   .all<{equipment_id:number;rule_id:number;signature:string;approved_by:number}>(),
  loadTuneupDue(db),
  loadTuneupWorkCoverage(db)
 ]);
 const index=new Map(approvals.results.map(a=>[a.equipment_id+':'+a.rule_id,a]));
 const candidates=rows.map(row=>{
  const approval=index.get(row.equipment_id+':'+row.rule_id);
  const signature=scheduleSignature(row);
  const approved=approval?.signature===signature;
  const covered=findTuneupWorkCoverage(row,coverage);
  let blockReason:string|null=null;
  if(covered)blockReason=covered.reason;
  else if(row.reason)blockReason=row.reason;
  else if(row.missing)blockReason='Verify the service baseline before enabling automatic work orders.';
  else if(row.status==='Not applicable')blockReason='This service does not apply to this truck.';
  else if(!approved)blockReason=approval?'The service configuration changed. Verify and approve the current intervals.':'Service intervals have not been approved for automation.';
  else if(row.status!=='Due / overdue')blockReason=row.status==='Due soon'?'Upcoming service is available for manual creation; automation waits until it is due.':'This service is not due.';
  return {
   ...row,signature,approved,approvalStale:!!approval&&!approved,
   approver:approval?.approved_by??null,existingRepairId:covered?.repairId??null,
   blockReason,eligible:blockReason===null
  };
 });
 return {enabled:settings?.enabled===1,rows:candidates};
}

export async function runTuneupAutomation(db:D1Database) {
 const setting=await db.prepare('SELECT enabled FROM tuneup_automation_settings WHERE id=1').first<{enabled:number}>();
 if(setting?.enabled!==1)return {enabled:false,processed:0,skipped:0,errors:[] as string[]};
 const preview=await previewTuneupAutomation(db);
 if(!preview.enabled)return {enabled:false,processed:0,skipped:0,errors:[] as string[]};
 // Filter represented work before applying the batch limit. Failed schedules
 // move behind untried schedules, so a persistent error cannot starve the fleet.
 const failures=await db.prepare("SELECT equipment_id,rule_id,MAX(id) last_failure FROM tuneup_automation_events WHERE action='create_error' GROUP BY equipment_id,rule_id")
  .all<{equipment_id:number;rule_id:number;last_failure:number}>();
 const lastFailure=new Map(failures.results.map(f=>[f.equipment_id+':'+f.rule_id,f.last_failure]));
 const eligible=preview.rows.filter(row=>row.eligible)
  .sort((a,b)=>(lastFailure.get(a.equipment_id+':'+a.rule_id)??0)-(lastFailure.get(b.equipment_id+':'+b.rule_id)??0))
  .slice(0,20);
 let processed=0,skipped=0;
 const errors:string[]=[];
 for(const row of eligible) {
  if(row.approver===null){skipped++;continue;}
  try {
   const result=await createTuneupWorkOrderResult(db,row,row.approver,{automationSignature:row.signature});
   if(!result.created){skipped++;continue;}
   processed++;
   await db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('create',?,?,?,?)")
    .bind(row.equipment_id,row.rule_id,result.repairId,row.approver).run();
  } catch(error) {
   if(error instanceof TuneupScheduleChangedError){skipped++;continue;}
   const details=row.unit+' / '+row.item_name+': '+(error instanceof Error?error.message:String(error));
   errors.push(details);
   await db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('create_error',?,?,?,?)")
    .bind(row.equipment_id,row.rule_id,details,row.approver).run();
  }
 }
 if(errors.length)await db.prepare("INSERT INTO tuneup_automation_events(action,details) VALUES('run_error',?)")
  .bind(JSON.stringify({processed,skipped,errors})).run();
 return {enabled:true,processed,skipped,errors};
}
