"use client";
import {useEffect,useState} from "react";
import type {TuneupComponentType} from '@/lib/tuneup-component-kinds';
type Group={id:number;kind:string;name:string;active:number};
type Assignment={equipment_id:number;kind:string;group_id:number};
export default function TuneupComponentEditor({equipmentId}:{equipmentId:number}){
 const [groups,setGroups]=useState<Group[]>([]),[types,setTypes]=useState<TuneupComponentType[]>([]),[assignments,setAssignments]=useState<Assignment[]>([]),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
 async function load(){const r=await fetch("/api/tuneup-groups",{cache:"no-store"});const d=await r.json();if(!r.ok)throw Error(d.error||"Component groups unavailable");setGroups(d.groups);setTypes(d.types);setAssignments(d.assignments);setReady(true);}
 useEffect(()=>{void load().catch(e=>setMessage(String(e.message||e)));},[equipmentId]);
 async function assign(groupId:string){
  if(!groupId)return;setBusy(true);setMessage("");
  async function post(body:Record<string,unknown>){const r=await fetch('/api/tuneup-groups',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Assignment failed.');return d;}
  try{
   const selector={groupId:Number(groupId),scope:'selected',equipmentIds:[equipmentId],mode:'replace_existing'};
   const {preview}=await post({action:'preview_assign',...selector});
   const row=preview.rows[0];
   if(!row)throw Error('This truck is no longer eligible. Refresh equipment.');
   if(row.status==='blocked')throw Error(row.reason||'Resolve outstanding linked work before changing this component.');
   if(row.status==='unchanged'){setMessage('This component is already selected.');return;}
   const group=groups.find(item=>item.id===Number(groupId));
   if(!window.confirm(`Select ${group?.name??'this component'} for ${row.unit}?${row.currentGroupName?` This replaces ${row.currentGroupName}; review the last-service record afterwards.`:''}`))return;
   await post({action:'apply_assign',...selector,previewVersion:preview.version,requestId:crypto.randomUUID(),confirm:true});
   await load();setMessage('Component assignment saved.');
  }catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
 }
 return <div className="wide" style={{gridColumn:"1 / -1",borderTop:"1px solid #dce3e8",paddingTop:10}}><strong>Tune-up component groups</strong><p className="cell-muted">Assignments save separately from equipment details. Changing a group does not transfer or reset service history automatically. <a href="/tuneup-groups">Add items or manage fleet selections</a></p>{message&&<p role="status">{message}</p>}{ready&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:10}}>{types.filter(type=>type.active||assignments.some(a=>a.equipment_id===equipmentId&&a.kind===type.kind)).map(type=><label key={type.kind}><span>{type.label}</span><select disabled={busy} value={assignments.find(a=>a.equipment_id===equipmentId&&a.kind===type.kind)?.group_id??""} onChange={e=>void assign(e.target.value)}><option value="" disabled>Not assigned</option>{groups.filter(g=>g.kind===type.kind&&g.active).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>)}</div>}</div>;
}
