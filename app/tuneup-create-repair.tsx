"use client";
import {useState} from "react";
export default function TuneupCreateRepair({equipmentId,ruleId,unit,item,disabled=false}:{equipmentId:number;ruleId:number;unit:string;item:string;disabled?:boolean}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[repairId,setRepairId]=useState("");
 async function create(){if(!window.confirm("Create a linked repair for "+unit+" — "+item+"?"))return;setBusy(true);setMessage("");try{const r=await fetch("/api/tuneup-work-orders",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({equipmentId,ruleId,confirm:true})});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||"Unable to create repair");setRepairId(d.repairId);setMessage("Linked repair available.");}catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 return <div>{repairId?<a href={"/repair-board?repairId="+encodeURIComponent(repairId)}>Open linked repair</a>:<button type="button" disabled={busy||disabled} onClick={()=>void create()}>{busy?"Creating…":"Create linked repair"}</button>}{message&&<div role="status">{message}</div>}</div>;
}
