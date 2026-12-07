import {loadTuneupDue} from './tuneup-due-data';

type Value=string|number|null;
type Body=Record<string,unknown>;
type Sql={sql:string;values:Value[]};
type Result=Record<string,unknown>;
type Group={id:number;kind:string;name:string;active:number;type_active:number};
type Rule={id:number;group_id:number;item_name:string;version:string;mileage_interval:number|null;time_interval_days:number|null;warning_miles:number;warning_days:number};
type Receipt={user_id:number;action:string;payload_hash:string;result_json:string};
export class TuneupConfigurationError extends Error {
 constructor(message:string,public status=400){super(message);}
}
function bad(message:string,status=400):never{throw new TuneupConfigurationError(message,status);}
function positive(value:unknown){const n=Number(value);if(!Number.isSafeInteger(n)||n<=0)bad('Select a valid record.');return n;}
function label(value:unknown){const s=String(value??'').trim();if(!s||s.length>120)bad('Enter a name of 1–120 characters.');return s;}
function requestId(value:unknown){const s=String(value??'');if(!/^[a-zA-Z0-9_.:-]{1,160}$/.test(s))bad('A valid request ID is required.');return s;}
function number(value:unknown,min:number){if(value==null||value==='')return null;const s=String(value).trim(),n=Number(s);if(!/^\d+$/.test(s)||!Number.isSafeInteger(n)||n<min||n>100000000)bad('Enter a whole number within the supported range.');return n;}
function intervals(body:Body){
 const miles=number(body.miles,1),days=number(body.days,1),warningMiles=number(body.warningMiles,0)??0,warningDays=number(body.warningDays,0)??0;
 if(miles===null&&days===null)bad('Enter a mileage or calendar interval.');
 if((days!==null&&days>36500)||(miles!==null&&warningMiles>miles)||(days!==null&&warningDays>days))bad('Check interval and warning limits.');
 return {miles,days,warningMiles,warningDays};
}
async function hash(value:unknown){const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))));return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
async function receipt(db:D1Database,id:string,userId:number,action:string,payloadHash:string){
 const found=await db.prepare('SELECT user_id,action,payload_hash,result_json FROM tuneup_configuration_requests WHERE request_id=?').bind(id).first<Receipt>();
 if(!found)return null;
 if(found.user_id!==userId||found.action!==action||found.payload_hash!==payloadHash)bad('This request ID was already used for a different change. Start a new request.',409);
 const result=JSON.parse(found.result_json) as Result;
 if(Object.hasOwn(result,'pending'))bad('This change is still being applied. Retry the same request.',409);
 return result;
}

type MutationPlan={guard:Sql;statements:D1PreparedStatement[];result:Sql;before?:unknown;conflict:string};
// Every mutation and audit entry shares one D1 transaction and one receipt.
// The pending nonce makes a concurrent retry a no-op, even after both requests
// initially saw no receipt. The committed response is returned to both callers.
async function mutate(db:D1Database,userId:number,action:string,id:string,payload:unknown,
 prepare:(owns:Sql)=>Promise<MutationPlan>):Promise<Result>{
 const digest=await hash(payload),previous=await receipt(db,id,userId,action,digest);if(previous)return previous;
 const pending=JSON.stringify({pending:crypto.randomUUID()});
 const owns:Sql={sql:'EXISTS(SELECT 1 FROM tuneup_configuration_requests WHERE request_id=? AND result_json=?)',values:[id,pending]};
 let plan:MutationPlan|undefined;
 try{
  plan=await prepare(owns);
  await db.batch([
   db.prepare(`INSERT INTO tuneup_configuration_requests(request_id,user_id,action,payload_hash,result_json,verified)
    SELECT ?,?,?,?,?,CASE WHEN ${plan.guard.sql} THEN 1 ELSE 0 END
    ON CONFLICT(request_id) DO NOTHING`).bind(id,userId,action,digest,pending,...plan.guard.values),
   ...plan.statements,
   db.prepare(`INSERT INTO tuneup_configuration_events(user_id,action,details,request_id)
    SELECT ?,?,json_object('request',json(?),'before',json(?),'result',json(${plan.result.sql})),? WHERE ${owns.sql}`)
    .bind(userId,action,JSON.stringify(payload),JSON.stringify(plan.before??null),...plan.result.values,id,...owns.values),
   db.prepare(`UPDATE tuneup_configuration_requests SET result_json=${plan.result.sql} WHERE request_id=? AND result_json=?`)
    .bind(...plan.result.values,id,pending)
  ]);
 }catch(error){
  const replay=await receipt(db,id,userId,action,digest);if(replay)return replay;
  if(error instanceof TuneupConfigurationError)throw error;
  const message=error instanceof Error?error.message:String(error);
  if(plan&&/constraint|assignment changed|outstanding linked|open linked|service name|baseline/i.test(message))bad(plan.conflict,409);
  throw error;
 }
 const saved=await receipt(db,id,userId,action,digest);if(!saved)bad('The change could not be recorded. Retry the same request.',409);return saved;
}

async function activeGroup(db:D1Database,id:number){
 const group=await db.prepare('SELECT g.id,g.kind,g.name,g.active,t.active type_active FROM tuneup_component_groups g JOIN tuneup_component_types t ON t.kind=g.kind WHERE g.id=?').bind(id).first<Group>();
 if(!group||!group.active||!group.type_active)bad('Select an active component group.');return group;
}
function groupGuard(group:Group):Sql{return {sql:'EXISTS(SELECT 1 FROM tuneup_component_groups g JOIN tuneup_component_types t ON t.kind=g.kind WHERE g.id=? AND g.kind=? AND g.name COLLATE BINARY=? AND g.active=1 AND t.active=1)',values:[group.id,group.kind,group.name]};}
async function assertServiceName(db:D1Database,name:string,kind:string){
 if(await db.prepare('SELECT 1 FROM tuneup_component_rules r JOIN tuneup_component_groups g ON g.id=r.group_id WHERE lower(trim(r.item_name))=lower(trim(?)) AND g.kind<>? LIMIT 1').bind(name,kind).first())bad('That service name is used by a different component. Use a distinct name so service history stays separate.',409);
}

export async function loadTuneupConfiguration(db:D1Database){
 const [types,groups,rules,equipment,assignments]=await Promise.all([
  db.prepare('SELECT kind,label,active,sort_order FROM tuneup_component_types ORDER BY sort_order,label').all(),
  db.prepare('SELECT * FROM tuneup_component_groups ORDER BY kind,name').all(),
  db.prepare('SELECT * FROM tuneup_component_rules ORDER BY group_id,item_name').all(),
  db.prepare("SELECT id,unit,engine,current_mileage FROM equipment WHERE active=1 AND archived_at IS NULL AND merged_into_equipment_id IS NULL AND equipment_type='truck' ORDER BY unit").all(),
  db.prepare('SELECT a.* FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id WHERE e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL').all()
 ]);
 return {types:types.results,groups:groups.results,rules:rules.results,equipment:equipment.results,assignments:assignments.results};
}

async function createService(db:D1Database,userId:number,body:Body){
 const id=requestId(body.requestId),name=label(body.name),interval=intervals(body),groupId=body.groupId==null||body.groupId===''?null:positive(body.groupId);
 const payload={name,groupId,...interval};
 return mutate(db,userId,'create_service',id,payload,async owns=>{
  const group=groupId===null?null:await activeGroup(db,groupId);
  const kind=group?.kind??'custom_'+crypto.randomUUID(),version=crypto.randomUUID();
  await assertServiceName(db,name,kind);
  if(group&&await db.prepare('SELECT 1 FROM tuneup_component_rules WHERE group_id=? AND lower(trim(item_name))=lower(trim(?))').bind(group.id,name).first())bad('This group already has that service. Edit its existing interval instead.',409);
  if(!group&&await db.prepare('SELECT 1 FROM tuneup_component_types WHERE lower(trim(label))=lower(trim(?))').bind(name).first())bad('A component with that name already exists. Choose its group to add a service.',409);
  const current=group?groupGuard(group):{sql:'NOT EXISTS(SELECT 1 FROM tuneup_component_types WHERE lower(trim(label))=lower(trim(?)))',values:[name]};
  const guard:Sql={sql:`${current.sql} AND NOT EXISTS(SELECT 1 FROM tuneup_component_rules r JOIN tuneup_component_groups g ON g.id=r.group_id WHERE lower(trim(r.item_name))=lower(trim(?)) AND (g.kind<>? OR g.id IS ?))`,values:[...current.values,name,kind,group?.id??null]};
  const writes:D1PreparedStatement[]=[];
  if(!group){
   writes.push(db.prepare(`INSERT INTO tuneup_component_types(kind,label,active,sort_order,created_by,updated_by) SELECT ?,?,1,1000,?,? WHERE ${owns.sql}`).bind(kind,name,userId,userId,...owns.values));
   writes.push(db.prepare(`INSERT INTO tuneup_component_groups(kind,name) SELECT ?,? WHERE ${owns.sql}`).bind(kind,name,...owns.values));
  }
  const groupSql=group?'?':'(SELECT id FROM tuneup_component_groups WHERE kind=? AND name=?)',groupValues:Value[]=group?[group.id]:[kind,name];
  writes.push(db.prepare(`INSERT INTO tuneup_component_rules(group_id,item_name,mileage_interval,time_interval_days,warning_miles,warning_days,version) SELECT ${groupSql},?,?,?,?,?,? WHERE ${owns.sql}`)
   .bind(...groupValues,name,interval.miles,interval.days,interval.warningMiles,interval.warningDays,version,...owns.values));
  return {guard,statements:writes,result:{sql:`(SELECT json_object('kind',g.kind,'groupId',g.id,'ruleId',r.id) FROM tuneup_component_rules r JOIN tuneup_component_groups g ON g.id=r.group_id WHERE g.id=${groupSql} AND lower(trim(r.item_name))=lower(trim(?)))`,values:[...groupValues,name]},conflict:'The component or service name changed or already exists. Refresh the setup screen.'};
 });
}

async function updateRule(db:D1Database,userId:number,body:Body){
 const id=requestId(body.requestId),ruleId=positive(body.ruleId),expectedVersion=String(body.expectedVersion??''),interval=intervals(body);
 if(!expectedVersion)bad('Refresh the service interval before editing it.');
 return mutate(db,userId,'update_rule',id,{ruleId,expectedVersion,...interval},async owns=>{
  const old=await db.prepare('SELECT * FROM tuneup_component_rules WHERE id=?').bind(ruleId).first<Rule>();
  if(!old||old.version!==expectedVersion)bad('This interval changed. Refresh it before saving.',409);
  const group=await activeGroup(db,old.group_id),active=groupGuard(group),version=crypto.randomUUID();
  const guard:Sql={sql:`${active.sql} AND EXISTS(SELECT 1 FROM tuneup_component_rules WHERE id=? AND version=? AND group_id=? AND item_name COLLATE BINARY=? AND mileage_interval IS ? AND time_interval_days IS ? AND warning_miles=? AND warning_days=?)`,values:[...active.values,ruleId,expectedVersion,old.group_id,old.item_name,old.mileage_interval,old.time_interval_days,old.warning_miles,old.warning_days]};
  return {guard,before:old,statements:[db.prepare(`UPDATE tuneup_component_rules SET mileage_interval=?,time_interval_days=?,warning_miles=?,warning_days=?,version=? WHERE id=? AND ${owns.sql}`).bind(interval.miles,interval.days,interval.warningMiles,interval.warningDays,version,ruleId,...owns.values)],result:{sql:"json_object('ruleId',?,'version',?)",values:[ruleId,version]},conflict:'This interval or component changed. Refresh it before saving.'};
 });
}

type AssignmentStatus='add'|'unchanged'|'conflict'|'replace'|'blocked';
type AssignmentRow={equipmentId:number;unit:string;currentGroupId:number|null;currentGroupName:string|null;assignedAt:string|null;status:AssignmentStatus};
type Selector={groupId:number;scope:'all'|'SC'|'DC'|'selected';equipmentIds:number[];mode:'fill_empty'|'replace_existing'};
function selector(body:Body):Selector{
 const scope=String(body.scope??'all'),mode=String(body.mode??'fill_empty');
 if(!['all','SC','DC','selected'].includes(scope)||!['fill_empty','replace_existing'].includes(mode))bad('Choose a valid fleet selection and assignment mode.');
 if(body.equipmentIds!=null&&!Array.isArray(body.equipmentIds))bad('Choose valid trucks.');
 const ids=Array.from(new Set(((body.equipmentIds??[]) as unknown[]).map(positive))).sort((a,b)=>a-b);
 if(ids.length>2000||(scope==='selected'&&!ids.length))bad('Select between 1 and 2,000 trucks.');
 return {groupId:positive(body.groupId),scope:scope as Selector['scope'],mode:mode as Selector['mode'],equipmentIds:scope==='selected'?ids:[]};
}
function fleetFilter(value:Selector):Sql{
 const active="e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL AND e.equipment_type='truck'";
 if(value.scope==='selected')return {sql:`${active} AND e.id IN(SELECT value FROM json_each(?))`,values:[JSON.stringify(value.equipmentIds)]};
 if(value.scope==='SC'||value.scope==='DC')return {sql:`${active} AND upper(replace(replace(replace(trim(e.unit),' ',''),char(9),''),char(10),'')) LIKE ?`,values:['%('+value.scope+')']};
 return {sql:active,values:[]};
}
async function assignmentPreview(db:D1Database,value:Selector){
 const group=await activeGroup(db,value.groupId),filter=fleetFilter(value);
 const [fleet,work,rules]=await Promise.all([
  db.prepare(`SELECT e.id equipmentId,e.unit,a.group_id currentGroupId,g.name currentGroupName,a.assigned_at assignedAt FROM equipment e LEFT JOIN equipment_tuneup_components a ON a.equipment_id=e.id AND a.kind=? LEFT JOIN tuneup_component_groups g ON g.id=a.group_id WHERE ${filter.sql} ORDER BY e.id`).bind(group.kind,...filter.values).all<Omit<AssignmentRow,'status'>>(),
  db.prepare("SELECT DISTINCT c.equipment_id FROM tuneup_repair_cycles c JOIN tuneup_component_rules r ON r.id=c.rule_id JOIN tuneup_component_groups g ON g.id=r.group_id JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id WHERE g.kind=? AND lower(p.status) NOT LIKE '%complete%' AND lower(p.status) NOT LIKE '%cancel%'").bind(group.kind).all<{equipment_id:number}>(),
  db.prepare('SELECT id,version,item_name,mileage_interval,time_interval_days,warning_miles,warning_days FROM tuneup_component_rules WHERE group_id=? ORDER BY id').bind(group.id).all<Rule>()
 ]);
 if(value.scope==='selected'&&fleet.results.length!==value.equipmentIds.length)bad('Selected trucks must still be active, unarchived fleet trucks. Refresh the selection.',409);
 const open=new Set(work.results.map(w=>w.equipment_id));
 const rows:AssignmentRow[]=fleet.results.map(row=>({...row,status:row.currentGroupId===group.id?'unchanged':row.currentGroupId!==null&&value.mode==='fill_empty'?'conflict':open.has(row.equipmentId)?'blocked':row.currentGroupId===null?'add':'replace'}));
 const counts={total:rows.length,add:0,unchanged:0,conflict:0,replace:0,blocked:0};for(const row of rows)counts[row.status]++;
 const ruleSnapshot=rules.results.map(r=>[r.id,r.version,r.item_name,r.mileage_interval,r.time_interval_days,r.warning_miles,r.warning_days]);
 const version=await hash({selector:value,group,rules:ruleSnapshot,rows});
 return {preview:{version,rows,counts},group,ruleSnapshot,filter};
}

async function applyAssignment(db:D1Database,userId:number,body:Body){
 const value=selector(body),id=requestId(body.requestId),expected=String(body.previewVersion??'');
 if(body.confirm!==true||!expected)bad('Review the fleet preview before applying assignments.');
 return mutate(db,userId,'apply_assign',id,{...value,previewVersion:expected},async owns=>{
  const loaded=await assignmentPreview(db,value),{preview,group,ruleSnapshot,filter}=loaded;
  if(preview.version!==expected)bad('The fleet preview changed. Review the updated trucks before applying.',409);
  if(preview.counts.blocked)bad('Resolve the listed open tune-up work before changing these components.',409);
  const changes=preview.rows.filter(r=>r.status==='add'||r.status==='replace'),allRows=JSON.stringify(preview.rows),changedRows=JSON.stringify(changes),active=groupGuard(group);
  const guard:Sql={sql:`${active.sql}
   AND (SELECT COUNT(*) FROM equipment e WHERE ${filter.sql})=?
   AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN equipment e ON e.id=json_extract(j.value,'$.equipmentId')
    LEFT JOIN equipment_tuneup_components a ON a.equipment_id=e.id AND a.kind=?
    WHERE e.id IS NULL OR e.unit IS NOT json_extract(j.value,'$.unit') OR a.group_id IS NOT json_extract(j.value,'$.currentGroupId') OR a.assigned_at IS NOT json_extract(j.value,'$.assignedAt')
     OR e.active<>1 OR e.archived_at IS NOT NULL OR e.merged_into_equipment_id IS NOT NULL OR e.equipment_type<>'truck')
   AND (SELECT json_group_array(json_array(id,version,item_name,mileage_interval,time_interval_days,warning_miles,warning_days)) FROM(SELECT id,version,item_name,mileage_interval,time_interval_days,warning_miles,warning_days FROM tuneup_component_rules WHERE group_id=? ORDER BY id))=?
   AND NOT EXISTS(SELECT 1 FROM tuneup_repair_cycles c JOIN tuneup_component_rules r ON r.id=c.rule_id JOIN tuneup_component_groups g ON g.id=r.group_id JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
    WHERE g.kind=? AND c.equipment_id IN(SELECT json_extract(value,'$.equipmentId') FROM json_each(?)) AND lower(p.status) NOT LIKE '%complete%' AND lower(p.status) NOT LIKE '%cancel%')`,
   values:[...active.values,...filter.values,preview.rows.length,allRows,group.kind,group.id,JSON.stringify(ruleSnapshot),group.kind,changedRows]};
  const assignedAt=new Date().toISOString()+'#'+crypto.randomUUID();
  return {guard,before:preview.rows,statements:[
   db.prepare(`INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by)
    SELECT json_extract(j.value,'$.equipmentId'),?,json_extract(j.value,'$.currentGroupId'),?,? FROM json_each(?) j WHERE ${owns.sql}`).bind(group.kind,group.id,userId,changedRows,...owns.values),
   db.prepare(`INSERT INTO equipment_tuneup_components(equipment_id,kind,group_id,assigned_at)
    SELECT json_extract(j.value,'$.equipmentId'),?,?,? FROM json_each(?) j WHERE ${owns.sql}
    ON CONFLICT(equipment_id,kind) DO UPDATE SET group_id=excluded.group_id,assigned_at=excluded.assigned_at`).bind(group.kind,group.id,assignedAt,changedRows,...owns.values)
  ],result:{sql:"json_object('groupId',?,'changed',?,'added',?,'replaced',?,'unchanged',?,'skipped',?)",values:[group.id,changes.length,preview.counts.add,preview.counts.replace,preview.counts.unchanged,preview.counts.conflict]},conflict:'The fleet, component configuration, or open work changed. Review a new preview before applying.'};
 });
}

export async function saveTuneupBaseline(db:D1Database,userId:number,body:Body){
 if(body.action!=='save_baseline'||body.confirm!==true)bad('Confirm the verified last-service information before saving.');
 const id=requestId(body.requestId),equipmentId=positive(body.equipmentId),ruleId=positive(body.ruleId);
 const assignmentAt=String(body.assignmentAt??''),expectedBaselineVersion=String(body.expectedBaselineVersion??''),expectedRuleVersion=String(body.expectedRuleVersion??'');
 if(!assignmentAt||!expectedBaselineVersion||!expectedRuleVersion)bad('Refresh this schedule before entering its last service.');
 const serviceDate=String(body.serviceDate??'').trim()||null,mileage=number(body.mileage,0),notes=String(body.notes??'').trim();
 if(!notes||notes.length>2000)bad('Enter verification notes of 1–2,000 characters.');
 if(serviceDate!==null){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const parsed=Date.parse(serviceDate+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)||!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==serviceDate||serviceDate<'1990-01-01'||serviceDate>today)bad('Enter the actual last-service date, no later than today.');
 }
 const payload={equipmentId,ruleId,assignmentAt,expectedBaselineVersion,expectedRuleVersion,serviceDate,mileage,notes};
 return mutate(db,userId,'save_baseline',id,payload,async owns=>{
  const row=(await loadTuneupDue(db)).find(r=>r.equipment_id===equipmentId&&r.rule_id===ruleId);
  if(!row||row.assigned_at!==assignmentAt||row.baselineVersion!==expectedBaselineVersion||row.ruleVersion!==expectedRuleVersion)bad('This schedule changed. Refresh its last-service information before saving.',409);
  if(row.baselineRepairId!==null)bad('A completed work order already provides the service record for this component. Review that completion instead.',409);
  if((row.mileage_interval!==null&&mileage===null)||(row.time_interval_days!==null&&serviceDate===null)||(serviceDate===null&&mileage===null))bad('Enter actual service mileage for mileage intervals and an actual service date for calendar intervals.');
  if(await db.prepare("SELECT 1 FROM tuneup_repair_cycles c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id WHERE c.equipment_id=? AND c.rule_id=? AND lower(p.status) NOT LIKE '%complete%' AND lower(p.status) NOT LIKE '%cancel%' LIMIT 1").bind(equipmentId,ruleId).first())bad('Resolve the open linked work order before changing this service baseline.',409);
  const installed=await db.prepare('SELECT installed_date,installed_mileage FROM tuneup_component_replacements WHERE equipment_id=? AND kind=? AND new_assignment_at=?')
   .bind(equipmentId,row.kind,assignmentAt).first<{installed_date:string;installed_mileage:number}>();
  if(installed&&((serviceDate!==null&&serviceDate<installed.installed_date)||(mileage!==null&&mileage<installed.installed_mileage)))bad('The service date and mileage cannot precede this component’s recorded physical installation.');
  const version=crypto.randomUUID(),source=JSON.parse(row.baselineVersion) as {imports:unknown[]};
  const guard:Sql={sql:`EXISTS(SELECT 1 FROM equipment_tuneup_components a JOIN equipment e ON e.id=a.equipment_id
    JOIN tuneup_component_groups g ON g.id=a.group_id JOIN tuneup_component_types t ON t.kind=g.kind JOIN tuneup_component_rules r ON r.group_id=g.id
    LEFT JOIN tuneup_unit_overrides o ON o.equipment_id=e.id AND o.rule_id=r.id AND o.assignment_at=a.assigned_at
    WHERE e.id=? AND r.id=? AND a.assigned_at=? AND r.version=? AND r.item_name COLLATE BINARY=?
     AND e.active=1 AND e.archived_at IS NULL AND e.merged_into_equipment_id IS NULL AND e.equipment_type='truck' AND g.active=1 AND t.active=1
     AND (CASE WHEN o.rule_id IS NULL THEN r.mileage_interval ELSE o.mileage_interval END) IS ?
     AND (CASE WHEN o.rule_id IS NULL THEN r.time_interval_days ELSE o.time_interval_days END) IS ?
     AND COALESCE(o.warning_miles,r.warning_miles)=? AND COALESCE(o.warning_days,r.warning_days)=? AND o.reason IS ?)
   AND NOT EXISTS(SELECT 1 FROM tuneup_component_replacements WHERE equipment_id=? AND kind=? AND new_assignment_at=?
    AND ((? IS NOT NULL AND installed_date>?) OR (? IS NOT NULL AND installed_mileage>?)))
   AND (SELECT version FROM tuneup_verified_baselines WHERE equipment_id=? AND rule_id=? AND assignment_at=?) IS ?
   AND NOT EXISTS(SELECT 1 FROM tuneup_service_completions c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id AND p.status='Completed' WHERE c.equipment_id=? AND c.rule_id=? AND c.assignment_at=?)
   AND (SELECT p.id FROM tuneup_component_replacements p JOIN tuneup_replacement_baselines b ON b.replacement_id=p.id WHERE p.equipment_id=? AND b.rule_id=? AND p.new_assignment_at=? LIMIT 1) IS ?
   AND (SELECT json_group_array(json_array(id,service_date,mileage,review_status)) FROM(SELECT id,service_date,mileage,review_status FROM tuneup_import_history WHERE equipment_id=? AND lower(trim(item_name))=lower(trim(?)) ORDER BY id))=?
   AND NOT EXISTS(SELECT 1 FROM tuneup_repair_cycles c JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id WHERE c.equipment_id=? AND c.rule_id=? AND lower(p.status) NOT LIKE '%complete%' AND lower(p.status) NOT LIKE '%cancel%')`,
   values:[equipmentId,ruleId,assignmentAt,row.rule_version,row.item_name,row.mileage_interval,row.time_interval_days,row.warning_miles,row.warning_days,row.override_reason,
    equipmentId,row.kind,assignmentAt,serviceDate,serviceDate,mileage,mileage,
    equipmentId,ruleId,assignmentAt,row.verifiedBaselineVersion,equipmentId,ruleId,assignmentAt,
    equipmentId,ruleId,assignmentAt,row.replacementBaselineId,equipmentId,row.item_name,JSON.stringify(source.imports),equipmentId,ruleId]};
  return {guard,before:{baselineSource:row.baselineSource,baselineDate:row.baselineDate,baselineMileage:row.baselineMileage,verifiedBaselineVersion:row.verifiedBaselineVersion,verifiedBaselineNotes:row.verifiedBaselineNotes},statements:[
   db.prepare(`INSERT INTO tuneup_verified_baselines(equipment_id,rule_id,assignment_at,service_date,mileage,notes,version,verified_by)
    SELECT ?,?,?,?,?,?,?,? WHERE ${owns.sql}
    ON CONFLICT(equipment_id,rule_id,assignment_at) DO UPDATE SET service_date=excluded.service_date,mileage=excluded.mileage,notes=excluded.notes,version=excluded.version,verified_by=excluded.verified_by,verified_at=CURRENT_TIMESTAMP`)
    .bind(equipmentId,ruleId,assignmentAt,serviceDate,mileage,notes,version,userId,...owns.values),
   db.prepare(`DELETE FROM tuneup_automation_approvals WHERE equipment_id=? AND rule_id=? AND ${owns.sql}`).bind(equipmentId,ruleId,...owns.values)
  ],result:{sql:"(SELECT json_object('equipmentId',equipment_id,'ruleId',rule_id,'verifiedBaselineId',id,'verifiedBaselineVersion',version,'baselineSource','verified') FROM tuneup_verified_baselines WHERE equipment_id=? AND rule_id=? AND assignment_at=?)",values:[equipmentId,ruleId,assignmentAt]},conflict:'The component, interval, baseline, or linked work changed. Refresh this schedule before saving.'};
 });
}

async function createGroup(db:D1Database,userId:number,body:Body){
 const kind=String(body.kind??''),name=label(body.name),id=requestId(body.requestId??crypto.randomUUID());
 return mutate(db,userId,'group',id,{kind,name},async owns=>{
  if(!await db.prepare('SELECT 1 FROM tuneup_component_types WHERE kind=? AND active=1').bind(kind).first())bad('Choose an active component type.');
  return {guard:{sql:'EXISTS(SELECT 1 FROM tuneup_component_types WHERE kind=? AND active=1) AND NOT EXISTS(SELECT 1 FROM tuneup_component_groups WHERE kind=? AND lower(trim(name))=lower(trim(?)))',values:[kind,kind,name]},
   statements:[db.prepare(`INSERT INTO tuneup_component_groups(kind,name) SELECT ?,? WHERE ${owns.sql}`).bind(kind,name,...owns.values)],
   result:{sql:"(SELECT json_object('kind',kind,'groupId',id) FROM tuneup_component_groups WHERE kind=? AND name=?)",values:[kind,name]},conflict:'That group already exists or its component type changed. Refresh the setup screen.'};
 });
}

export async function configureTuneup(db:D1Database,userId:number,body:Body):Promise<Result>{
 if(body.action==='create_service')return createService(db,userId,body);
 if(body.action==='update_rule')return updateRule(db,userId,body);
 if(body.action==='preview_assign')return {preview:(await assignmentPreview(db,selector(body))).preview};
 if(body.action==='apply_assign')return applyAssignment(db,userId,body);
 if(body.action==='group')return createGroup(db,userId,body);
 if(body.action==='rule'){
  const groupId=positive(body.groupId),name=label(body.name);
  const existing=await db.prepare('SELECT id,version FROM tuneup_component_rules WHERE group_id=? AND lower(trim(item_name))=lower(trim(?))').bind(groupId,name).first<{id:number;version:string}>();
  const legacy={...body,requestId:body.requestId??crypto.randomUUID()};
  return existing?updateRule(db,userId,{...legacy,ruleId:existing.id,expectedVersion:body.expectedVersion??existing.version}):createService(db,userId,{...legacy,groupId,name});
 }
 if(body.action==='assign'){
  const value=selector({groupId:body.groupId,scope:'selected',equipmentIds:[positive(body.equipmentId)],mode:'replace_existing'});
  const preview=(await assignmentPreview(db,value)).preview;
  if(body.assignmentAt!==undefined&&preview.rows[0]?.assignedAt!==body.assignmentAt)bad('This component assignment changed. Refresh the truck before saving.',409);
  return applyAssignment(db,userId,{...value,requestId:body.requestId??crypto.randomUUID(),previewVersion:preview.version,confirm:true});
 }
 bad('Unknown tune-up configuration action.');
}
