"use client";

import {useRef,useState} from 'react';

type Row={equipment_id:number;rule_id:number;assigned_at:string;unit:string;item_name:string;mileage_interval:number|null;time_interval_days:number|null;baselineDate:string|null;baselineMileage:number|null;baselineSource:string;baselineVersion:string;ruleVersion:string;verifiedBaselineNotes:string|null};

export default function BaselineEditor({row,onSaved}:{row:Row;onSaved:()=>void}){
 const[open,setOpen]=useState(false),[serviceDate,setServiceDate]=useState(row.baselineDate??''),[mileage,setMileage]=useState(String(row.baselineMileage??'')),[notes,setNotes]=useState(row.verifiedBaselineNotes??''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const request=useRef<{key:string;id:string}|null>(null);
 if(row.baselineSource==='completed')return <small>Last service comes from a completed work order.</small>;
 async function save(){
  setBusy(true);setMessage('');
  const payload={action:'save_baseline',equipmentId:row.equipment_id,ruleId:row.rule_id,assignmentAt:row.assigned_at,expectedBaselineVersion:row.baselineVersion,expectedRuleVersion:row.ruleVersion,serviceDate,mileage,notes,confirm:true};
  const key=JSON.stringify(payload);if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()};
  try{
   const response=await fetch('/api/tuneup-baselines',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,requestId:request.current.id})});
   const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error||'Last service could not be saved.');
   setOpen(false);request.current=null;onSaved();
  }catch(error){setMessage(error instanceof Error?error.message:'Last service could not be saved.');}finally{setBusy(false);}
 }
 return <div style={{marginTop:8}}>
  <button type="button" onClick={()=>setOpen(value=>!value)}>{row.baselineSource==='verified'?'Edit verified last service':'Record last service'}</button>
  {row.baselineSource==='verified'&&<small style={{display:'block'}}>Last service verified by a manager.</small>}
  {open&&<form onSubmit={event=>{event.preventDefault();void save();}} style={{display:'grid',gap:10,padding:12,marginTop:8,border:'1px solid #bdccc5',borderRadius:8,minWidth:240,background:'#f4f8f5'}}>
   <strong>{row.unit} — {row.item_name}</strong>
   <p style={{margin:0,fontSize:12}}>Enter the last service you can verify from a record. Required fields follow this service’s interval.</p>
   <label style={{display:'grid',gap:4}}>Last service date{row.time_interval_days!==null?' *':' (optional)'}<input type="date" required={row.time_interval_days!==null} value={serviceDate} onChange={event=>setServiceDate(event.target.value)} disabled={busy}/></label>
   <label style={{display:'grid',gap:4}}>Mileage at that service{row.mileage_interval!==null?' *':' (optional)'}<input type="number" min="0" max="100000000" step="1" required={row.mileage_interval!==null} value={mileage} onChange={event=>setMileage(event.target.value)} disabled={busy}/></label>
   <label style={{display:'grid',gap:4}}>How was it verified?<textarea required maxLength={500} value={notes} onChange={event=>setNotes(event.target.value)} placeholder="Work-order number, invoice, or other service record" disabled={busy}/></label>
   <small>This saves a verified starting point for this truck and service. Review its automation approval afterwards.</small>
   <button disabled={busy}>{busy?'Saving…':'Save verified last service'}</button><button type="button" disabled={busy} onClick={()=>setOpen(false)}>Cancel</button>
   {message&&<span role="status">{message}</span>}
  </form>}
 </div>;
}
