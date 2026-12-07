"use client";

import {useEffect,useMemo,useRef,useState} from 'react';
import {tuneupComponentLabel,type TuneupComponentType} from '@/lib/tuneup-component-kinds';
import styles from './tuneup-groups.module.css';

type Group={id:number;kind:string;name:string;active:number};
type Interval={miles:string;days:string;warningMiles:string;warningDays:string};
type Rule={id:number;group_id:number;item_name:string;mileage_interval:number|null;time_interval_days:number|null;warning_miles:number;warning_days:number;version:string};
type Truck={id:number;unit:string;engine:string|null;current_mileage:number|null};
type Assignment={equipment_id:number;kind:string;group_id:number;assigned_at:string};
type Data={types:TuneupComponentType[];groups:Group[];rules:Rule[];equipment:Truck[];assignments:Assignment[]};
type Scope='all'|'SC'|'DC'|'selected';
type PreviewStatus='add'|'unchanged'|'conflict'|'replace'|'blocked';
type Preview={version:string;rows:{equipmentId:number;unit:string;currentGroupId:number|null;currentGroupName:string|null;assignedAt:string|null;status:PreviewStatus;reason?:string}[];counts:{total:number;add:number;unchanged:number;conflict:number;replace:number;blocked:number}};
type RequestRef={current:{key:string;id:string}|null};
const emptyInterval=():Interval=>({miles:'',days:'',warningMiles:'',warningDays:''});
const statuses:Record<PreviewStatus,string>={add:'Add selection',unchanged:'Already selected',conflict:'Keep existing selection',replace:'Replace selection',blocked:'Needs review'};

function requestId(ref:RequestRef,payload:unknown){
 const key=JSON.stringify(payload);
 if(ref.current?.key!==key)ref.current={key,id:crypto.randomUUID()};
 return ref.current.id;
}

function IntervalFields({value,onChange,disabled}:{value:Interval;onChange:(value:Interval)=>void;disabled:boolean}){
 const fields:[keyof Interval,string,number,number][]=[['miles','Mileage interval',1,100000000],['days','Calendar interval (days)',1,36500],['warningMiles','Warn before due (miles)',0,100000000],['warningDays','Warn before due (days)',0,36500]];
 return <div className={styles.grid}>{fields.map(([key,label,min,max])=><label key={key}>{label}<input type="number" min={min} max={max} step="1" value={value[key]} disabled={disabled} onChange={event=>onChange({...value,[key]:event.target.value})} placeholder={key.startsWith('warning')?'0':'Optional'}/></label>)}</div>;
}

async function post<T extends {error?:string}>(body:Record<string,unknown>):Promise<T>{
 const response=await fetch('/api/tuneup-groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const result=await response.json() as T;
 if(!response.ok)throw Error(result.error||'The change could not be saved.');
 return result;
}

export default function Page(){
 const[data,setData]=useState<Data|null>(null),[message,setMessage]=useState('Loading tune-up setup…'),[busy,setBusy]=useState(false);
 const[itemName,setItemName]=useState(''),[createMode,setCreateMode]=useState('independent'),[existingGroup,setExistingGroup]=useState(''),[newInterval,setNewInterval]=useState(emptyInterval);
 const[ruleId,setRuleId]=useState(''),[editInterval,setEditInterval]=useState(emptyInterval);
 const[bulkGroup,setBulkGroup]=useState(''),[scope,setScope]=useState<Scope>('all'),[equipmentIds,setEquipmentIds]=useState<number[]>([]),[replaceExisting,setReplaceExisting]=useState(false),[unitSearch,setUnitSearch]=useState(''),[preview,setPreview]=useState<Preview|null>(null);
 const[reviewKind,setReviewKind]=useState(''),[reviewSearch,setReviewSearch]=useState('');
 const[groupKind,setGroupKind]=useState('engine'),[groupName,setGroupName]=useState('');
 const createRequest=useRef<{key:string;id:string}|null>(null),editRequest=useRef<{key:string;id:string}|null>(null),applyRequest=useRef<{key:string;id:string}|null>(null);
 const assignmentsSection=useRef<HTMLElement|null>(null);
 async function load(){
  const response=await fetch('/api/tuneup-groups',{cache:'no-store'}),result=await response.json();
  if(!response.ok)throw Error(result.error||'Tune-up setup could not be loaded.');
  setData(result);
 }
 useEffect(()=>{void load().then(()=>setMessage('')).catch(error=>setMessage(error.message));},[]);
 const types=data?.types??[],groups=(data?.groups??[]).filter(group=>group.active),rules=data?.rules??[];
 const label=(kind:string)=>tuneupComponentLabel(kind,types);
 const groupLabel=(group:Group)=>`${label(group.kind)} — ${group.name}`;
 const selectedRule=rules.find(rule=>rule.id===Number(ruleId));
 useEffect(()=>{
  if(!selectedRule){setEditInterval(emptyInterval());return;}
  setEditInterval({miles:String(selectedRule.mileage_interval??''),days:String(selectedRule.time_interval_days??''),warningMiles:String(selectedRule.warning_miles),warningDays:String(selectedRule.warning_days)});
 },[selectedRule?.id,selectedRule?.version]);
 useEffect(()=>{if(!reviewKind&&types.length)setReviewKind(types[0].kind);},[types,reviewKind]);
 const selector=useMemo(()=>({groupId:Number(bulkGroup),scope,equipmentIds:scope==='selected'?[...equipmentIds].sort((a,b)=>a-b):[],mode:replaceExisting?'replace_existing':'fill_empty'}),[bulkGroup,scope,equipmentIds,replaceExisting]);
 useEffect(()=>{setPreview(null);applyRequest.current=null;},[selector]);
 const trucks=useMemo(()=>(data?.equipment??[]).slice().sort((a,b)=>a.unit.localeCompare(b.unit,undefined,{numeric:true})),[data]);
 const selectable=trucks.filter(truck=>(truck.unit+' '+(truck.engine??'')).toLowerCase().includes(unitSearch.trim().toLowerCase()));
 const reviewed=trucks.filter(truck=>(truck.unit+' '+(truck.engine??'')).toLowerCase().includes(reviewSearch.trim().toLowerCase()));
 const assignmentIndex=useMemo(()=>new Map((data?.assignments??[]).map(row=>[row.equipment_id+':'+row.kind,row])),[data]);
 const existingGroupCount=data?.assignments.filter(row=>row.group_id===Number(existingGroup)).length??0;
 const changes=preview?(preview.counts.add+preview.counts.replace):0;

 async function createService(){
  setBusy(true);setMessage('');
  const payload={action:'create_service',name:itemName.trim(),...newInterval,...(createMode==='existing'?{groupId:Number(existingGroup)}:{})};
  try{
   const result=await post<{ok:boolean;kind:string;groupId:number;ruleId:number;error?:string}>({...payload,requestId:requestId(createRequest,payload)});
   await load();setRuleId(String(result.ruleId));setBulkGroup(String(result.groupId));setReviewKind(result.kind);setReplaceExisting(false);setEquipmentIds([]);setScope(createMode==='existing'?'selected':'all');
   setMessage(createMode==='existing'?`${itemName.trim()} was added to this group and is available for its ${existingGroupCount} assigned truck${existingGroupCount===1?'':'s'}. You can select additional trucks below.`:`${itemName.trim()} was added. Choose which trucks should have it below.`);setItemName('');setNewInterval(emptyInterval());createRequest.current=null;
   assignmentsSection.current?.scrollIntoView({behavior:'smooth',block:'start'});
  }catch(error){setMessage(error instanceof Error?error.message:'The item could not be added.');}finally{setBusy(false);}
 }
 async function updateRule(){
  if(!selectedRule)return;
  setBusy(true);setMessage('');
  const payload={action:'update_rule',ruleId:selectedRule.id,expectedVersion:selectedRule.version,...editInterval};
  try{await post({...payload,requestId:requestId(editRequest,payload)});await load();editRequest.current=null;setMessage('Service intervals saved.');}
  catch(error){setMessage(error instanceof Error?error.message:'Intervals could not be saved.');}finally{setBusy(false);}
 }
 async function previewAssignments(){
  setBusy(true);setMessage('');setPreview(null);
  try{const result=await post<{preview:Preview;error?:string}>({action:'preview_assign',...selector});setPreview(result.preview);}
  catch(error){setMessage(error instanceof Error?error.message:'The fleet preview could not be loaded.');}finally{setBusy(false);}
 }
 async function applyAssignments(){
  if(!preview)return;
  setBusy(true);setMessage('');
  const payload={action:'apply_assign',...selector,previewVersion:preview.version,confirm:true};
  try{await post({...payload,requestId:requestId(applyRequest,payload)});await load();setPreview(null);applyRequest.current=null;setMessage(`${changes} truck selection${changes===1?'':'s'} saved. Open the due list to review the last-service records.`);}
  catch(error){setMessage(error instanceof Error?error.message:'Selections could not be saved.');}finally{setBusy(false);}
 }
 async function addGroup(){
  setBusy(true);setMessage('');
  try{await post({action:'group',kind:groupKind,name:groupName.trim()});await load();setMessage('Component group added. You can now add its service intervals above.');setGroupName('');}
  catch(error){setMessage(error instanceof Error?error.message:'The group could not be added.');}finally{setBusy(false);}
 }

 return <main className={styles.page}>
  <nav className={styles.nav}><a href="/setup-center">← Setup</a><a href="/tuneup-due">Due list & last service</a><a href="/tuneup-matrix">Fleet matrix</a><a href="/tuneup-replacements">Component replacements</a><a href="/tuneup-history">Imported history</a></nav>
  <header className={styles.header}><div><p className={styles.eyebrow}>NORTHERN LOGISTICS · MAINTENANCE</p><h1>Tune-Up Setup</h1><p>Add services, set their intervals, and choose which trucks have them.</p></div><button disabled={busy} onClick={()=>void load().then(()=>setMessage('Setup refreshed.')).catch(error=>setMessage(error.message))}>Reload setup</button></header>
  <div role="status" aria-live="polite" className={message?styles.notice:styles.message}>{message}</div>

  <section className={styles.panel}><h2>1. Add a tune-up item</h2><p className={styles.help}>A new independent item gets its own selection. You can keep it alongside every item already assigned to a truck.</p>
   <form onSubmit={event=>{event.preventDefault();void createService();}}>
    <div className={styles.grid}><label>Item name<input required maxLength={120} value={itemName} onChange={event=>setItemName(event.target.value)} placeholder="For example, cab air filter" disabled={busy||!data}/></label><label>Add as<select value={createMode} onChange={event=>setCreateMode(event.target.value)} disabled={busy||!data}><option value="independent">New independent item</option><option value="existing">Service for an existing group</option></select></label>{createMode==='existing'&&<label>Existing component group<select required value={existingGroup} onChange={event=>setExistingGroup(event.target.value)} disabled={busy}><option value="">Choose group</option>{groups.map(group=><option key={group.id} value={group.id}>{groupLabel(group)}</option>)}</select></label>}</div>
    {createMode==='existing'&&existingGroup&&<p className={styles.help}>Adding this service makes it available for all {existingGroupCount} trucks currently assigned to this group.</p>}
    <IntervalFields value={newInterval} onChange={setNewInterval} disabled={busy||!data}/><p className={styles.help}>Enter miles, days, or both. Service becomes due when either interval is reached.</p>
    <button className={styles.primary} disabled={busy||!data}>{busy?'Working…':'Add tune-up item'}</button>
   </form>
  </section>

  <section className={styles.panel}><h2>2. Edit service intervals</h2><p className={styles.help}>Choose an existing service to change its interval. Its service history stays attached to the same item.</p>
   <form onSubmit={event=>{event.preventDefault();void updateRule();}}><label className={styles.wideLabel}>Service<select required value={ruleId} onChange={event=>setRuleId(event.target.value)} disabled={busy||!data}><option value="">Choose service</option>{rules.map(rule=><option key={rule.id} value={rule.id}>{data?.groups.find(group=>group.id===rule.group_id)?.name} — {rule.item_name}</option>)}</select></label>
    {selectedRule&&<><IntervalFields value={editInterval} onChange={setEditInterval} disabled={busy}/><p className={styles.help}>{data?.assignments.filter(row=>row.group_id===selectedRule.group_id).length??0} trucks use this group. Any separately configured truck intervals keep their own settings.</p><button className={styles.primary} disabled={busy}>Save intervals</button></>}
   </form>
  </section>

  <section className={styles.panel} ref={assignmentsSection}><h2>3. Choose trucks</h2><p className={styles.help}>Preview the exact trucks before saving. This updates the trucks currently in the fleet.</p>
   <div className={styles.grid}><label>Tune-up group<select value={bulkGroup} onChange={event=>setBulkGroup(event.target.value)} disabled={busy||!data}><option value="">Choose group</option>{groups.map(group=><option key={group.id} value={group.id}>{groupLabel(group)}</option>)}</select></label><label>Apply to<select value={scope} onChange={event=>setScope(event.target.value as Scope)} disabled={busy}><option value="all">All active trucks</option><option value="SC">(SC) trucks</option><option value="DC">(DC) trucks</option><option value="selected">Selected trucks</option></select></label></div>
   {scope==='selected'&&<fieldset className={styles.truckPicker}><legend>Select trucks · {equipmentIds.length} selected</legend><input aria-label="Search trucks to select" placeholder="Search unit or engine" value={unitSearch} onChange={event=>setUnitSearch(event.target.value)} disabled={busy}/><div className={styles.truckChoices}>{selectable.map(truck=><label key={truck.id}><input type="checkbox" checked={equipmentIds.includes(truck.id)} disabled={busy} onChange={event=>setEquipmentIds(current=>event.target.checked?[...current,truck.id]:current.filter(id=>id!==truck.id))}/>{truck.unit}</label>)}</div></fieldset>}
   <label className={styles.checkbox}><input type="checkbox" checked={replaceExisting} onChange={event=>setReplaceExisting(event.target.checked)} disabled={busy}/>Replace a different selection for this component</label><p className={styles.help}>Existing different selections are kept unless you choose to replace them. Other components are unaffected.</p>
   <button disabled={busy||!bulkGroup||(scope==='selected'&&!equipmentIds.length)} onClick={()=>void previewAssignments()}>Preview truck selections</button>
   {preview&&<div className={styles.preview}><h3>Review before saving</h3><div className={styles.counts}><span><strong>{preview.counts.add}</strong> to add</span><span><strong>{preview.counts.replace}</strong> to replace</span><span><strong>{preview.counts.unchanged}</strong> already selected</span><span><strong>{preview.counts.conflict}</strong> kept as they are</span>{preview.counts.blocked>0&&<span><strong>{preview.counts.blocked}</strong> need review</span>}</div>
    {preview.counts.replace>0&&<p className={styles.warning}>Replacing a component selection requires reviewing its last-service record before scheduling more work.</p>}
    {preview.counts.blocked>0&&<p className={styles.warning}>Resolve the listed open work before applying these selections, then preview again.</p>}
    <div className={styles.scroll}><table><thead><tr><th>Unit</th><th>Current selection</th><th>Change</th></tr></thead><tbody>{preview.rows.map(row=><tr key={row.equipmentId}><td>{row.unit}</td><td>{row.currentGroupName||'Not assigned'}</td><td>{statuses[row.status]}{row.reason&&<small>{row.reason}</small>}</td></tr>)}</tbody></table></div>
    <button className={styles.primary} disabled={busy||!changes||preview.counts.blocked>0} onClick={()=>void applyAssignments()}>{busy?'Saving…':`Save ${changes} truck selection${changes===1?'':'s'}`}</button>
   </div>}
   <p className={styles.help}>After assigning a new item, use <a href="/tuneup-due">Due list & last service</a> to record its verified last service. <a href="/tuneup-automation">Automatic repair controls</a> are managed separately.</p>
  </section>

  <section className={styles.panel}><h2>Current fleet selections</h2><div className={styles.grid}><label>Component<select value={reviewKind} onChange={event=>setReviewKind(event.target.value)}>{types.map(type=><option key={type.kind} value={type.kind}>{type.label}</option>)}</select></label><label>Find truck<input placeholder="Unit or engine" value={reviewSearch} onChange={event=>setReviewSearch(event.target.value)}/></label></div><div className={styles.scroll}><table><thead><tr><th>Unit</th><th>{label(reviewKind)||'Component'}</th></tr></thead><tbody>{reviewed.map(truck=>{const assignment=assignmentIndex.get(truck.id+':'+reviewKind);return <tr key={truck.id}><td><a href={'/unit?unit='+encodeURIComponent(truck.unit)}>{truck.unit}</a></td><td>{assignment?data?.groups.find(group=>group.id===assignment.group_id)?.name:'Not assigned'}</td></tr>;})}</tbody></table></div></section>

  <details className={styles.panel}><summary>Advanced: add another component model or group</summary><p className={styles.help}>Use this for another engine model or a different service profile for an existing component.</p><form onSubmit={event=>{event.preventDefault();void addGroup();}}><div className={styles.grid}><label>Component<select value={groupKind} onChange={event=>setGroupKind(event.target.value)} disabled={busy}>{types.filter(type=>type.active).map(type=><option key={type.kind} value={type.kind}>{type.label}</option>)}</select></label><label>Group name<input required maxLength={120} value={groupName} onChange={event=>setGroupName(event.target.value)} placeholder="Manufacturer, model, or profile" disabled={busy}/></label></div><button disabled={busy||!data}>Add group</button></form></details>
 </main>;
}
