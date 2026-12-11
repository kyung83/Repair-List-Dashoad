"use client";

import {useEffect,useState,type CSSProperties} from "react";

type History={id:number;previousMinutes:number;newMinutes:number;changedAt:string;changedBy:string;reason:string};
type Settings={
 minutes:number;defaultMinutes:number;options:number[];nextRefreshAt:string|null;
 updatedAt:string;history:History[];
};
function friendly(minutes:number){return minutes<60?`${minutes} minutes`:`${minutes/60} hour${minutes===60?"":"s"}`;}
function localTime(value:string|null){if(!value)return "Not available";const time=new Date(value.includes("T")?value:value.replace(" ","T")+"Z");return Number.isNaN(time.getTime())?value:time.toLocaleString();}
const page:CSSProperties={minHeight:"100vh",background:"#f4f6f4",color:"#172c25",padding:"clamp(16px,3vw,38px)"};
const card:CSSProperties={background:"white",border:"1px solid #dae3de",borderRadius:14,padding:20,marginTop:16,maxWidth:990};
const button:CSSProperties={padding:"10px 16px",borderRadius:9,fontWeight:800,cursor:"pointer",background:"#1e584a",color:"white",border:"1px solid #1e584a"};
const secondary:CSSProperties={...button,background:"#fff",color:"#1e584a",border:"1px solid #aab9b0"};
export default function GeotabRefreshSettingsPage(){
 const[settings,setSettings]=useState<Settings|null>(null);
 const[minutes,setMinutes]=useState("120");
 const[reason,setReason]=useState("");
 const[loading,setLoading]=useState(true);
 const[busy,setBusy]=useState("");
 const[message,setMessage]=useState("");
 const[error,setError]=useState("");

 async function load(){
  const response=await fetch("/api/admin/geotab-refresh",{cache:"no-store"});
  if(response.status===401){window.location.assign("/login?returnTo=/admin/geotab-refresh");return;}
  const payload=await response.json() as Settings&{error?:string};
  if(!response.ok)throw new Error(payload.error||"Geotab refresh settings could not be loaded.");
  setSettings(payload);setMinutes(String(payload.minutes));
 }
 useEffect(()=>{void load().catch(e=>setError(e instanceof Error?e.message:"Unable to load settings.")).finally(()=>setLoading(false));},[]);

 async function save(){
  setBusy("save");setError("");setMessage("");
  try{
   const response=await fetch("/api/admin/geotab-refresh",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"save",minutes:Number(minutes),reason:reason.trim()})});
   const result=await response.json() as Settings&{ok?:boolean;changed?:boolean;error?:string};
   if(!response.ok||!result.ok)throw new Error(result.error||"Couldn't save refresh schedule.");
   setSettings(result);setMinutes(String(result.minutes));setReason("");
   setMessage(result.changed?`Saved. GPS, yard locations, customer zones and city/state will refresh every ${friendly(result.minutes)}. No code change or deployment required.`:"No changes needed. This interval is already active.");
  }catch(e){setError(e instanceof Error?e.message:"Couldn't save refresh schedule.");}
  finally{setBusy("");}
 }
 async function refreshNow(){
  if(!window.confirm("Run the Geotab GPS, yard and customer-zone/city lookup now? This contacts Geotab immediately and does NOT change the saved schedule."))return;
  setBusy("refresh");setError("");setMessage("");
  try{
   const response=await fetch("/api/yard-status",{method:"POST"});
   const result=await response.json() as {ok?:boolean;error?:string;message?:string};
   if(!response.ok||!result.ok)throw new Error(result.error||"Geotab refresh failed.");
   setMessage(result.message||"Location refresh requested successfully.");
   await load();
  }catch(e){setError(e instanceof Error?e.message:"Geotab refresh failed.");}
  finally{setBusy("");}
 }
 return <main style={page}>
  <a href="/setup-center" style={{fontSize:13,color:"#356a5b"}}>← Setup Home</a>
  <h1 style={{fontSize:30,margin:"16px 0 5px"}}>Geotab Refresh Settings</h1>
  <p style={{maxWidth:780,color:"#5d7067",fontSize:14,lineHeight:1.6}}>
   Manage how often the maintenance system asks Geotab for truck/trailer GPS positions, Northern yard assignments, and off-yard customer-zone or city/state labels. Administrators can change this without touching GitHub or Cloudflare.
  </p>
  {loading&&<p>Loading settings…</p>}
  {error&&<div role="alert" style={{...card,color:"#a32e23",borderColor:"#dcb8b0"}}>{error}</div>}
  {message&&<div role="status" style={{...card,color:"#24644c",borderColor:"#a6cbb8"}}>{message}</div>}
  {settings&&<section style={card}>
   <p style={{fontSize:12,color:"#60776a",fontWeight:850,letterSpacing:".08em",margin:0}}>GPS + CUSTOMER LOCATIONS</p>
   <h2 style={{margin:"6px 0 12px",fontSize:22}}>Automatic refresh interval</h2>
   <p style={{fontSize:13,color:"#536a5d"}}>Current interval: <strong>{friendly(settings.minutes)}</strong> · Next scheduled update: <strong>{localTime(settings.nextRefreshAt)}</strong></p>
   <div style={{display:"grid",gap:9,maxWidth:480}}>
    <label htmlFor="gps-interval" style={{fontWeight:800,fontSize:13}}>Refresh every</label>
    <select id="gps-interval" value={minutes} onChange={e=>setMinutes(e.target.value)} disabled={Boolean(busy)} style={{padding:12,borderRadius:9,border:"1px solid #a8b9b0",fontSize:15,background:"#fff"}}>
     {settings.options.map(value=><option value={value} key={value}>{friendly(value)}{value===120?" (default)":""}</option>)}
    </select>
    {Number(minutes)<120&&<p style={{color:"#935117",fontSize:12}}>More frequent refreshes make additional Geotab requests. Use a shorter interval only when needed.</p>}
    <label htmlFor="gps-reason" style={{fontWeight:800,fontSize:13}}>Reason for changing (optional)</label>
    <input id="gps-reason" maxLength={250} disabled={Boolean(busy)} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Example: Busy-season truck swaps" style={{padding:11,borderRadius:9,border:"1px solid #a8b9b0",fontSize:14}}/>
   </div>
   <div style={{display:"flex",gap:10,marginTop:18,flexWrap:"wrap"}}>
    <button type="button" disabled={Boolean(busy)||Number(minutes)===settings.minutes} style={{...button,opacity:(Boolean(busy)||Number(minutes)===settings.minutes)?0.5:1}} onClick={()=>void save()}>{busy==="save"?"Saving…":"Save refresh schedule"}</button>
    <button type="button" disabled={Boolean(busy)} onClick={()=>void refreshNow()} style={secondary}>{busy==="refresh"?"Refreshing…":"Run location refresh now"}</button>
   </div>
   <p style={{fontSize:12,color:"#607268",lineHeight:1.6,marginTop:16}}>
    The GPS and customer-zone/city lookups use the same saved interval. Other routines, including fleet data, DVIR and tune-up automation, retain their existing schedules. The separate 30-minute breakdown check is not affected.
   </p>
  </section>}
  {settings&&<section style={card}>
   <h2 style={{margin:"0 0 8px",fontSize:20}}>Recent settings changes</h2>
   <p style={{fontSize:12,color:"#63746b"}}>Only administrators can change this schedule. Each change is recorded for review.</p>
   {!settings.history.length?<p style={{color:"#63746b",fontSize:13}}>No refresh-interval changes recorded yet. Default: 2 hours.</p>:<div style={{display:"grid",gap:9}}>
    {settings.history.map(entry=><div key={entry.id} style={{padding:"10px 12px",border:"1px solid #e4e9e5",borderRadius:9,fontSize:13}}>
     <strong>{friendly(entry.previousMinutes)} → {friendly(entry.newMinutes)}</strong>
     <div style={{color:"#6b7972",marginTop:3}}>{entry.changedBy} · {localTime(entry.changedAt)}</div>
     {entry.reason&&<div style={{marginTop:5}}>{entry.reason}</div>}
    </div>)}
   </div>}
  </section>}
 </main>;
}
