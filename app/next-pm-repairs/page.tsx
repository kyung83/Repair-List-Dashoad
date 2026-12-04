"use client";

import {useEffect,useMemo,useState} from 'react';
import MaintenanceTabs from '../maintenance-tabs';
import TuneupOpportunities from '../tuneup-opportunities';

type EventType='pm'|'annual';
type Equipment={id:number;unit:string;location:string;driver:string};
type FutureRepair={id:number;equipmentId:number;repairId:string;description:string;queueStatus:'pending'|'attached';repairStatus:string;targetEventType:EventType;targetRepairId:string|null;unit:string;location:string;plannedParts:{id:number}[]};
type Data={user:{displayName:string;role:string};equipment:Equipment[];futureRepairs:FutureRepair[]};
type Result=Data&{ok?:boolean;error?:string};
const service=(value:EventType)=>value==='annual'?'Next Annual':'Next PM';

export default function PlannedRepairsPage(){
 const[data,setData]=useState<Data|null>(null);
 const[unit,setUnit]=useState('');
 const[target,setTarget]=useState<EventType>('pm');
 const[description,setDescription]=useState('');
 const[message,setMessage]=useState('');
 const[busy,setBusy]=useState(false);

 async function load(){
  const response=await fetch('/api/future-repairs',{cache:'no-store'});
  const payload=await response.json() as Data&{error?:string};
  if(!response.ok)throw new Error(payload.error||'Planned repairs could not be loaded.');
  setData(payload);
 }
 useEffect(()=>{void load().catch(error=>setMessage(error instanceof Error?error.message:'Planned repairs could not be loaded.'));},[]);

 async function post(body:Record<string,unknown>,success:string){
  setBusy(true);setMessage('');
  try{
   const response=await fetch('/api/future-repairs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
   const payload=await response.json() as Result;
   if(!response.ok||!payload.ok)throw new Error(payload.error||'Planned repair change failed.');
   await load();setMessage(success);return true;
  }catch(error){setMessage(error instanceof Error?error.message:'Planned repair change failed.');return false;}
  finally{setBusy(false);}
 }
 async function add(){
  const found=data?.equipment.find(item=>item.unit.trim().toLowerCase()===unit.trim().toLowerCase());
  if(!found){setMessage('Choose a unit from the list first.');return;}
  if(!description.trim()){setMessage('Enter what needs to be repaired.');return;}
  if(await post({action:'createFutureRepair',equipmentId:found.id,targetEventType:target,description},`Planned repair saved for Unit ${found.unit} — next shop visit.`)){
   setUnit('');setDescription('');
  }
 }
 async function remove(item:FutureRepair){
  if(window.confirm(`Remove this planned repair from Unit ${item.unit}?`))await post({action:'cancelFutureRepair',itemId:item.id},`Planned repair removed from Unit ${item.unit}.`);
 }

 const waiting=useMemo(()=>(data?.futureRepairs??[]).filter(item=>item.queueStatus==='pending'&&!item.targetRepairId&&!/complete|cancel/i.test(item.repairStatus)),[data]);
 const groups=useMemo(()=>{
  const map=new Map<number,{equipmentId:number;unit:string;location:string;items:FutureRepair[]}>();
  for(const item of waiting){
   const group=map.get(item.equipmentId);
   if(group)group.items.push(item);
   else map.set(item.equipmentId,{equipmentId:item.equipmentId,unit:item.unit,location:item.location,items:[item]});
  }
  return [...map.values()].sort((a,b)=>a.unit.localeCompare(b.unit,undefined,{numeric:true,sensitivity:'base'}));
 },[waiting]);

 return <main className="easy-page"><div className="easy-page-narrow">
  <MaintenanceTabs/>
  <p className="easy-eyebrow">OFFICE / DRIVER REQUESTS</p>
  <h1 className="easy-title">Planned Repairs</h1>
  <p className="easy-subtitle">Save work that can wait for the unit’s next shop visit. It joins the first repair, DVIR, PM or Annual work order opened for that unit.</p>
  <p><a href="/repair-board">Active shop repairs →</a> · <a href="/breakdowns">Roadside breakdowns →</a></p>
  {message&&<div className="easy-notice" role="status">{message}</div>}
  <TuneupOpportunities/>

  <section className="easy-card easy-card-body" style={{marginTop:18}}>
   <h2 className="easy-section-title">Add a planned repair</h2>
   <p className="easy-section-copy">Example: Unit 483 passenger mirror is loose — handle it at the next shop visit.</p>
   <div style={{marginTop:12,display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10}}>
    <label style={{display:'grid',gap:6,fontWeight:850}}>Unit
     <input className="easy-search-input" list="future-units" value={unit} onChange={event=>setUnit(event.target.value)} placeholder="Type unit number"/>
     <datalist id="future-units">{(data?.equipment??[]).map(item=><option key={item.id} value={item.unit}>{item.location}{item.driver?` — ${item.driver}`:''}</option>)}</datalist>
    </label>
    <label style={{display:'grid',gap:6,fontWeight:850}}>Requested service
     <select className="easy-search-input" value={target} onChange={event=>setTarget(event.target.value as EventType)}><option value="pm">Next PM</option><option value="annual">Next Annual</option></select>
    </label>
   </div>
   <p className="easy-section-copy" style={{marginTop:8}}>The requested service is saved for reference. An earlier shop visit brings this work forward too.</p>
   <label style={{marginTop:10,display:'grid',gap:6,fontWeight:850}}>What needs repair?
    <textarea className="easy-note" value={description} onChange={event=>setDescription(event.target.value)} placeholder="Type what the caller or driver reported."/>
   </label>
   <div className="easy-actions" style={{marginTop:10}}><button className="easy-button orange" disabled={busy} onClick={()=>void add()}>{busy?'Saving…':'Save Planned Repair'}</button></div>
  </section>

  <section style={{marginTop:22}}>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:12}}>
    <div><h2 className="easy-section-title">Waiting for next shop visit</h2><p className="easy-section-copy">Once a work order is opened, its attached repairs appear on the Repair Board.</p></div>
    <span className="easy-badge orange">{waiting.length} WAITING</span>
   </div>
   <div style={{marginTop:10,display:'grid',gap:10}}>{groups.map(group=><article className="easy-card easy-card-body" key={group.equipmentId}>
    <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'baseline'}}>
     <div><strong style={{fontSize:19}}>Unit {group.unit}</strong><span style={{display:'block',fontSize:12,color:'#6b7784'}}>{group.location||'Location not set'}</span></div>
     <a className="easy-button" style={{minHeight:36}} href={`/unit?unit=${encodeURIComponent(group.unit)}`}>Open Unit</a>
    </div>
    <div className="easy-list" style={{marginTop:9}}>{group.items.map(item=><div className="easy-row" key={item.id}>
     <div className="easy-row-main"><strong>{item.description}</strong><span>Waiting for next shop visit · Originally requested for {service(item.targetEventType)}{item.plannedParts.length?` · ${item.plannedParts.length} planned part${item.plannedParts.length===1?'':'s'}`:''}</span></div>
     <div className="easy-actions"><span className="easy-badge orange">NEXT SHOP VISIT</span><button className="easy-button" disabled={busy} onClick={()=>void remove(item)}>Remove</button></div>
    </div>)}</div>
   </article>)}{data&&!groups.length&&<div className="easy-card easy-empty">No repairs are waiting for the next shop visit. <a href="/repair-board">Open the Repair Board to see active work.</a></div>}{!data&&!message&&<div className="easy-card easy-empty">Loading planned repairs…</div>}</div>
  </section>
 </div></main>;
}
