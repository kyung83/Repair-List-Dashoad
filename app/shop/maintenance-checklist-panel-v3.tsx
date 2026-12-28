"use client";

import {useEffect,useState,type ReactNode} from 'react';
import MaintenanceChecklistPanelV2 from './maintenance-checklist-panel-v2';
import TrailerAnnualShortcut from './trailer-annual-shortcut';
import PmSheetDetails from './pm-sheet-details';
import TechnicianRepairTools from './technician-repair-tools-v2';
import TechnicianRepairReview from './technician-repair-review';
import RepairTypeChecklistPanel from './repair-type-checklist-panel';
import type {ChecklistData,Part} from './maintenance-types';

type Props={repairId:string;canWork:boolean;parts?:Part[];children?:ReactNode;compact?:boolean;showNotes?:boolean;active?:boolean};

export default function MaintenanceChecklistPanelV3(props:Props){
  const[checklist,setChecklist]=useState<ChecklistData|null>(null);
  const[inspectionOpen,setInspectionOpen]=useState(false);

  useEffect(()=>{setInspectionOpen(Boolean(props.compact&&props.canWork));setChecklist(null)},[props.repairId,props.compact,props.canWork]);

  useEffect(()=>{
    if(props.active===false)return;
    let cancelled=false;
    async function load(){
      try{
        const r=await fetch(`/api/maintenance-checklist?repairId=${encodeURIComponent(props.repairId)}`,{cache:'no-store'});
        const p=await r.json() as ChecklistData;
        if(!cancelled&&r.ok)setChecklist(p);
      }catch{}
    }
    void load();
    const id=window.setInterval(()=>void load(),3000);
    return()=>{cancelled=true;window.clearInterval(id)};
  },[props.repairId,props.active]);

  const showTires=Boolean(
    checklist?.started&&
    checklist.eventType==='pm'&&
    checklist.status==='in_progress'&&
    Number(checklist.pendingCount??checklist.items.filter(i=>i.result==='pending').length)>0
  );

  const maintenanceLabel=checklist?.eventType==='annual'?'Annual Inspection':'PM Inspection';
  const maintenanceProgress=checklist?`${checklist.items.filter(item=>item.result!=='pending').length}/${checklist.items.length} answered`:'';

  return <>
    <RepairTypeChecklistPanel repairId={props.repairId} canWork={props.canWork}/>
    {checklist&&<section style={maintenanceLauncher}>
      <button type="button" onClick={()=>setInspectionOpen(open=>!open)} style={maintenanceLauncherButton} aria-expanded={inspectionOpen}>
        <span style={maintenanceLauncherIcon}>▣</span>
        <span style={{minWidth:0,textAlign:'left',display:'grid',gap:3}}>
          <strong style={{fontSize:15,color:'#17324a'}}>{maintenanceLabel}{checklist.eventType==='pm'&&checklist.pmBodyType?' · '+checklist.pmBodyType:''}</strong>
          {checklist.eventType==='pm'&&checklist.pmBodyType&&checklist.templateName&&<span style={{fontSize:12,color:'#365b49'}}>{checklist.templateName}{checklist.templateVersion?' · v'+checklist.templateVersion:''}</span>}
          <span style={{fontSize:12,color:'#617180'}}>{inspectionOpen?'Current PM / Annual layout is open below.':'Open the PM / Annual checklist exactly as it is today.'}{maintenanceProgress?` · ${maintenanceProgress}`:''}</span>
        </span>
        <span style={maintenanceLauncherAction}>{inspectionOpen?'CLOSE':'OPEN'}</span>
      </button>
    </section>}
    {checklist?.eventType==='pm'&&checklist.equipmentType==='trailer'&&<TrailerAnnualShortcut pmRepairId={props.repairId} canWork={props.canWork} active={props.active!==false}/>}
    {inspectionOpen&&showTires&&<PmSheetDetails repairId={props.repairId} canWork={props.canWork} tiresOnly/>}
    {checklist&&inspectionOpen&&<MaintenanceChecklistPanelV2 {...props}/>}
    {props.showNotes!==false&&(props.compact?<div id="pilot-notes" style={{scrollMarginTop:74}}><TechnicianRepairTools repairId={props.repairId} canWork={props.canWork} mode="notes" compact={props.compact}/></div>:<TechnicianRepairTools repairId={props.repairId} canWork={props.canWork} mode="notes" compact={props.compact}/>)}
    {props.children}
    <TechnicianRepairReview repairId={props.repairId} canWork={props.canWork} checklist={checklist}/>
  </>;
}

const maintenanceLauncher={marginTop:16,border:'1px solid #cfd9e2',borderRadius:14,background:'#fff',overflow:'hidden',boxShadow:'0 4px 14px #13283d0a'} as const;
const maintenanceLauncherButton={width:'100%',border:0,background:'transparent',padding:'15px',display:'grid',gridTemplateColumns:'38px minmax(0,1fr) auto',gap:11,alignItems:'center',cursor:'pointer'} as const;
const maintenanceLauncherIcon={width:38,height:38,borderRadius:10,display:'grid',placeItems:'center',background:'#edf4fb',color:'#17324a',fontSize:20,fontWeight:950} as const;
const maintenanceLauncherAction={borderRadius:8,padding:'8px 10px',background:'#176fe6',color:'#fff',fontSize:11,fontWeight:950,lineHeight:1} as const;