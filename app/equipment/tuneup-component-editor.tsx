"use client";
import {useEffect,useState} from "react";
import {TUNEUP_COMPONENT_KINDS as kinds} from '@/lib/tuneup-component-kinds';
type Group={id:number;kind:string;name:string;active:number};
type Assignment={equipment_id:number;kind:string;group_id:number};
export default function TuneupComponentEditor({equipmentId}:{equipmentId:number}){
 const [groups,setGroups]=useState<Group[]>([]),[assignments,setAssignments]=useState<Assignment[]>([]),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
 async function load(){const r=await fetch("/api/tuneup-groups",{cache:"no-store"});const d=await r.json();if(!r.ok)throw Error(d.error||"Component groups unavailable");setGroups(d.groups);setAssignments(d.assignments);setReady(true);}
 useEffect(()=>{void load().catch(e=>setMessage(String(e.message||e)));},[equipmentId]);
 async function assign(groupId:string){if(!groupId||!window.confirm("Save component assignment now? Changing a group requires reviewing the service baseline."))return;setBusy(true);setMessage("");try{const r=await fetch("/api/tuneup-groups",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"assign",equipmentId,groupId})});const d=await r.json();if(!r.ok)throw Error(d.error||"Assignment failed");await load();setMessage("Component assignment saved.");}catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 return <div className="wide" style={{gridColumn:"1 / -1",borderTop:"1px solid #dce3e8",paddingTop:10}}><strong>Tune-up component groups</strong><p className="cell-muted">Assignments save separately from equipment details. Changing a group does not transfer or reset service history automatically. <a href="/tuneup-groups">Manage groups</a></p>{message&&<p role="status">{message}</p>}{ready&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:10}}>{kinds.map(([kind,label])=><label key={kind}><span>{label}</span><select disabled={busy} value={assignments.find(a=>a.equipment_id===equipmentId&&a.kind===kind)?.group_id??""} onChange={e=>void assign(e.target.value)}><option value="" disabled>Not assigned</option>{groups.filter(g=>g.kind===kind&&g.active).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>)}</div>}</div>;
}
