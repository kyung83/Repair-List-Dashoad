import {loadTuneupDue} from './tuneup-due-data';
import {createTuneupWorkOrder,type TuneupRow} from './tuneup-create-work-order';
export function scheduleSignature(r:TuneupRow){return JSON.stringify([r.assigned_at,r.mileage_interval,r.time_interval_days,r.warning_miles,r.warning_days,r.override_reason]);}
export async function previewTuneupAutomation(db:D1Database){
 const [settings,approvals,rows]=await Promise.all([db.prepare('SELECT enabled,updated_by FROM tuneup_automation_settings WHERE id=1').first<{enabled:number;updated_by:number|null}>(),db.prepare('SELECT * FROM tuneup_automation_approvals').all<{equipment_id:number;rule_id:number;signature:string;approved_by:number}>(),loadTuneupDue(db)]);
 const index=new Map(approvals.results.map(a=>[a.equipment_id+':'+a.rule_id,a]));
 const candidates=rows.map(r=>{const a=index.get(r.equipment_id+':'+r.rule_id);const approved=a?.signature===scheduleSignature(r);return {...r,approved,approvalStale:!!a&&!approved,approver:a?.approved_by??null,eligible:approved&&!r.missing&&!r.reason&&r.status==='Due / overdue'};});
 return {enabled:settings?.enabled===1,rows:candidates};
}
export async function runTuneupAutomation(db:D1Database){
 const setting=await db.prepare('SELECT enabled FROM tuneup_automation_settings WHERE id=1').first<{enabled:number}>();
 if(setting?.enabled!==1)return {enabled:false,processed:0};
 const preview=await previewTuneupAutomation(db);
 const eligible=preview.rows.filter(r=>r.eligible).slice(0,20);
 let processed=0;const errors:string[]=[];
 for(const row of eligible){
 const current=await db.prepare('SELECT s.enabled,a.signature FROM tuneup_automation_settings s JOIN tuneup_automation_approvals a ON a.equipment_id=? AND a.rule_id=? WHERE s.id=1').bind(row.equipment_id,row.rule_id).first<{enabled:number;signature:string}>();
 if(current?.enabled!==1||current.signature!==scheduleSignature(row)||!row.approver)continue;
 try{const fresh=(await loadTuneupDue(db)).find(r=>r.equipment_id===row.equipment_id&&r.rule_id===row.rule_id);if(!fresh||fresh.status!=='Due / overdue'||fresh.missing||fresh.reason||scheduleSignature(fresh)!==current.signature)continue;const repairId=await createTuneupWorkOrder(db,fresh,row.approver);processed++;await db.prepare("INSERT INTO tuneup_automation_events(action,equipment_id,rule_id,details,user_id) VALUES('ensure',?,?,?,?)").bind(row.equipment_id,row.rule_id,repairId,row.approver).run();}catch(e){errors.push(row.unit+': '+String(e));}
 }
 return {enabled:true,processed,errors};
}
