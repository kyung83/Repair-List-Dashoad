"use client";

import {useCallback,useEffect,useState} from 'react';
import styles from './tuneup-automation.module.css';

type Row={equipment_id:number;rule_id:number;unit:string;item_name:string;group_name:string;mileage_interval:number|null;time_interval_days:number|null;warning_miles:number;warning_days:number;override_reason:string|null;baselineDate:string|null;baselineMileage:number|null;status:string;reason:string|null;missing:boolean;approved:boolean;approvalStale:boolean;eligible:boolean;signature:string;existingRepairId:string|null;blockReason:string|null};
type Event={id:number;action:string;details:string;created_at:string;unit:string|null;item_name:string|null;actor:string|null};
type Data={enabled:boolean;canEnable:boolean;rows:Row[];events:Event[]};
const filters=['All','Ready to create','Existing work','Approved','Needs review'];
const eventLabels:Record<string,string>={enable:'Automatic generation enabled',disable:'Automatic generation disabled',approve:'Schedule verified and approved',revoke:'Schedule approval withdrawn',create:'Linked repair created',ensure:'Linked repair checked',create_error:'Work-order creation needs review',run_error:'Scheduled run needs review',run:'Scheduled run'};

function interval(row:Row){
 const parts=[];
 if(row.mileage_interval!==null)parts.push(`${row.mileage_interval.toLocaleString()} miles`);
 if(row.time_interval_days!==null)parts.push(`${row.time_interval_days.toLocaleString()} days`);
 return parts.join(' or ');
}
function eventTime(value:string){
 const date=new Date(value.includes('T')?value:value.replace(' ','T')+'Z');
 return Number.isNaN(date.getTime())?value:date.toLocaleString();
}
function runDetails(value:string){
 try{
  const result=JSON.parse(value) as {processed?:number;skipped?:number;errors?:string[]};
  return `${result.processed??0} repairs created. ${result.errors?.join(' ')||'Review the next scheduled run.'}`;
 }catch{return value;}
}

export default function TuneupAutomation(){
 const [data,setData]=useState<Data|null>(null);
 const [query,setQuery]=useState('');
 const [filter,setFilter]=useState('All');
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('Loading schedules…');
 const load=useCallback(async()=>{
  const response=await fetch('/api/tuneup-automation',{cache:'no-store'});
  const payload=await response.json();
  if(!response.ok)throw Error(payload.error||'Preview unavailable.');
  setData(payload);setMessage('');
 },[]);
 useEffect(()=>{void load().catch(error=>setMessage(error instanceof Error?error.message:'Preview unavailable.'));},[load]);
 async function act(action:string,row?:Row){
  if(action==='enable'&&!window.confirm('Enable automatic repair creation for verified, approved schedules when they are due?'))return;
  if(action==='approve'&&!window.confirm(`Confirm the actual service interval and last service evidence have been verified for Unit ${row?.unit} — ${row?.item_name}. Interval: ${row?interval(row):''}.`))return;
  setBusy(true);setMessage('');
  try{
   const response=await fetch('/api/tuneup-automation',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,equipmentId:row?.equipment_id,ruleId:row?.rule_id,signature:row?.signature,confirm:true})});
   const payload=await response.json();
   if(!response.ok)throw Error(payload.error||'Action failed.');
   await load();
   setMessage(action==='enable'?'Automatic generation enabled.':action==='disable'?'Automatic generation disabled.':action==='approve'?'Schedule approved.':'Approval withdrawn.');
  }catch(error){setMessage(error instanceof Error?error.message:'Action failed.');}
  finally{setBusy(false);}
 }
 const rows=data?.rows.filter(row=>[row.unit,row.item_name,row.group_name].join(' ').toLowerCase().includes(query.trim().toLowerCase())).filter(row=>filter==='All'||filter==='Ready to create'&&row.eligible||filter==='Existing work'&&!!row.existingRepairId||filter==='Approved'&&row.approved||filter==='Needs review'&&(!row.approved||row.missing||!!row.reason))??[];
 const approved=data?.rows.filter(row=>row.approved).length??0;
 const ready=data?.rows.filter(row=>row.eligible).length??0;
 const existing=data?.rows.filter(row=>row.existingRepairId).length??0;
 return <main className={styles.page}>
  <nav className={styles.nav} aria-label="Tune-up pages"><a href="/tuneup-due">Due dashboard</a><a href="/tuneup-matrix">Fleet matrix</a><a href="/tuneup-groups">Component groups &amp; intervals</a><a href="/repair-board">Repair Board</a></nav>
  <header><p className={styles.eyebrow}>NORTHERN LOGISTICS · MAINTENANCE</p><h1>Tune-Up Automation</h1><p>Verify the actual service intervals, review the last service evidence, then approve each truck’s schedule.</p></header>
  <section className={styles.control} aria-label="Automatic generation controls">
   <div><h2>Automatic generation <span className={data?.enabled?styles.on:styles.off}>{data?data.enabled?'ON':'OFF':'Unknown'}</span></h2>
    <p>{data?.enabled?'Approved, due schedules are checked after the two-hour fleet sync.':'The preview is available while automatic generation is off.'} Each run creates up to 20 new repairs. Existing work is excluded.</p>
    <p>Changes to a component, interval, warning, or override require the affected schedule to be approved again. Due-soon items remain available for manual planning.</p>
   </div>
   <div className={styles.switch}><button className={styles.primary} disabled={!data||busy||!data.enabled&&(!data.canEnable||!approved)} onClick={()=>void act(data?.enabled?'disable':'enable')}>{data?.enabled?'Disable automation':'Enable automation'}</button>{data&&!data.enabled&&!data.canEnable&&<small>An administrator can enable automation. Managers can approve schedules and disable it.</small>}{data?.canEnable&&!approved&&<small>Approve a verified schedule before enabling.</small>}</div>
  </section>
  <div className={styles.counts}><div><strong>{approved}</strong><span>Approved schedules</span></div><div><strong>{ready}</strong><span>{data?.enabled?'Ready to create':'Would create when enabled'}</span></div><div><strong>{existing}</strong><span>Already covered by work</span></div></div>
  <p role="status" aria-live="polite" className={styles.message}>{message}</p>
  <section className={styles.panel} aria-label="Dry-run preview">
   <div className={styles.toolbar}><div><h2>Dry-run preview</h2><p>Viewing or refreshing this list never creates repairs.</p></div><button disabled={busy} onClick={()=>void load().catch(error=>setMessage(error instanceof Error?error.message:'Preview unavailable.'))}>Refresh preview</button></div>
   <div className={styles.filters}><input aria-label="Search schedules" placeholder="Search unit, group or service" value={query} onChange={event=>setQuery(event.target.value)}/><select aria-label="Filter schedules" value={filter} onChange={event=>setFilter(event.target.value)}>{filters.map(value=><option key={value}>{value}</option>)}</select><span>{rows.length} schedules</span></div>
   {data&&!data.rows.length?<div className={styles.empty}><h3>No service intervals configured yet</h3><p>Imported service history is available. Enter the verified mileage or calendar intervals in Component Groups to calculate due schedules.</p><a href="/tuneup-groups">Configure service intervals →</a></div>:<div className={styles.scroll}><table><thead><tr>{['Truck / service','Verified interval','Last service','Due status','Preview result','Approval'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={`${row.equipment_id}:${row.rule_id}`}>
    <td><strong>Unit {row.unit}</strong><div>{row.item_name}</div><small>{row.group_name}</small></td>
    <td>{interval(row)}{row.mileage_interval!==null&&row.time_interval_days!==null&&<small>Whichever comes first</small>}<small>Warning: {row.warning_miles.toLocaleString()} mi / {row.warning_days} days</small>{row.override_reason&&<small>Truck override: {row.override_reason}</small>}</td>
    <td>{row.baselineDate??'Date not verified'}<small>{row.baselineMileage!==null?`${row.baselineMileage.toLocaleString()} miles`:'Mileage not verified'}</small></td>
    <td><strong>{row.status}</strong>{row.reason&&<small>{row.reason}</small>}{row.missing&&row.status!=='Not applicable'&&<small>Missing or invalid service evidence</small>}</td>
    <td>{row.eligible?<strong className={styles.ready}>{data.enabled?'Ready to create':'Would create when enabled'}</strong>:row.blockReason||'Not due for automatic creation'}{row.existingRepairId&&<a className={styles.repairLink} href={`/repair-board?repairId=${encodeURIComponent(row.existingRepairId)}`}>View linked work</a>}</td>
    <td><strong>{row.approved?'Approved':row.approvalStale?'Approval needs renewal':'Not approved'}</strong><div className={styles.rowActions}>{(row.approved||row.approvalStale)&&<button disabled={busy} onClick={()=>void act('revoke',row)}>Revoke</button>}{!row.approved&&!row.missing&&!row.reason&&row.status!=='Not applicable'&&<button disabled={busy} onClick={()=>void act('approve',row)}>Approve verified schedule</button>}</div></td>
   </tr>)}</tbody></table>{data&&rows.length===0&&<p className={styles.empty}>No schedules match this search.</p>}</div>}
  </section>
  <section className={styles.panel} aria-label="Recent automation activity"><h2>Recent activity</h2>{data?.events.length?<ol className={styles.events}>{data.events.map(event=><li key={event.id}><div><strong>{eventLabels[event.action]||event.action}</strong>{event.unit&&<span> · Unit {event.unit} {event.item_name&&`· ${event.item_name}`}</span>}{/^repair-\d+$/.test(event.details)&&<a href={`/repair-board?repairId=${encodeURIComponent(event.details)}`}> View repair</a>}{event.action==='run_error'&&<p>{runDetails(event.details)}</p>}</div><small>{eventTime(event.created_at)} · {event.actor||'Scheduled automation'}</small></li>)}</ol>:<p>No automation activity recorded yet.</p>}</section>
 </main>;
}
