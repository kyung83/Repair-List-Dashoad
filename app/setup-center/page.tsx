"use client";

import {useEffect,useMemo,useState} from "react";

type Role="viewer"|"mechanic"|"dispatch"|"manager"|"admin";
type User={displayName:string;role:Role};
type SetupLink={label:string;href:string;description:string;adminOnly?:boolean;search?:string;reviewOnly?:boolean;highRisk?:boolean};
type SetupGroup={title:string;description:string;links:SetupLink[]};

const groups:SetupGroup[]=[
  {
    title:"Maintenance Setup",
    description:"PM, Annual, repair types, checklists, and recurring maintenance programs.",
    links:[
      {label:"PM Schedule Setup",href:"/pm-schedules",description:"Change PM mileage, time intervals and service rotations.",search:"oil maintenance schedule unit"},
      {label:"Custom PM Builder",href:"/maintenance-programs",description:"Build custom and rotational maintenance programs."},
      {label:"Tune-Up Setup",href:"/tuneup-groups",description:"Add tune-up items, edit service intervals, and apply selections across the fleet.",search:"espar batteries dryer fluid power steering differential"},
      {label:"Tune-Up Due & Baselines",href:"/tuneup-due",description:"Correct last-service dates, odometer baselines, and special exceptions.",search:"schedule due mileage service history"},
      {label:"Tune-Up Automation",href:"/tuneup-automation",description:"Approve automatic tune-up work orders and enable or disable creation.",search:"automatic repair approval"},
      {label:"PM & Annual Checklists",href:"/maintenance-checklists",description:"Edit PM and Annual questions, forms and required items.",search:"truck trailer inspect safety photos"},
      {label:"Annual Schedule Setup",href:"/annual-schedules",description:"Change annual dates, warnings and Repair Board lead days.",search:"overdue inspection reminders"},
      {label:"PM Kits",href:"/pm-kits",description:"Standard parts kits for PM work."},
      {label:"Repair Types",href:"/repair-types",description:"Edit repair categories, subcategories, and required checklists.",search:"job types fixes shop repairs"},
      {label:"Indirect Labor Categories",href:"/indirect-labor-categories",description:"Add, rename, reorder, and disable the activity choices technicians use for indirect labor."},
      {label:"Shop Duties",href:"/shop-duties",description:"Bathroom rotation, shift checks, monthly duties, and archives.",search:"cleaning assignment checklists"},
    ],
  },
  {
    title:"Parts Setup",
    description:"Warehouse structure used by Inventory, Receiving, Transfers, and Current Work.",
    links:[
      {label:"Parts Warehouses",href:"/admin/warehouses",description:"Add, archive, restore, and manage parts warehouses.",adminOnly:true},
      {label:"Inventory",href:"/inventory",description:"Part catalog, reorder minimums, bins, vendors and stock.",search:"warehouse item quantity location"},
      {label:"Barcode Labels",href:"/inventory/labels",description:"Print single or bulk shelf and part labels, choose label sizes, and reprint any label.",search:"barcode print scanner printer sticker bin shelf code39 labels"},
      {label:"Transfers & Cross-Refs",href:"/inventory-transfer",description:"Cross-reference numbers and warehouse transfers."},
    ],
  },
  {
    title:"Breakdown & Operations",
    description:"Breakdown workflow rules, yard integrations, email, and texting.",
    links:[
      {label:"Breakdown Setup",href:"/breakdowns/setup",description:"Breakdown categories, subcategories and form requirements.",search:"roadside driver tires accident"},
      {label:"Breakdown Vendors",href:"/breakdown-vendors",description:"View, add, edit, archive, and manage roadside vendors."},
      {label:"Yard Check API",href:"/admin/yard-check-api",description:"Manage Yard Check integration keys and access.",adminOnly:true,search:"google sheet yard location api"},
      {label:"Breakdown Email",href:"/admin/gmail",description:"Change the sending Google account, breakdown recipient and Gmail connection.",adminOnly:true,search:"google gmail account sender mailbox switch replace login alert notification recipient"},
      {label:"Breakdown Texting",href:"/admin/twilio",description:"Manage SMS contacts, coverage schedules, and Twilio.",adminOnly:true,search:"texts reminders phone alert notification on call vacation"},
    ],
  },
  {
    title:"Users & Fleet Connections",
    description:"User access plus Geotab identity, mileage, and device connections.",
    links:[
      {label:"Master Equipment",href:"/equipment",description:"Add, edit, archive or restore trucks and trailers.",search:"units fleet vehicles VIN license plate make model"},
      {label:"Users & Access",href:"/admin/users",description:"Manage logins, permissions, yard access, assigned warehouses, shifts, and workdays.",adminOnly:true,search:"technician mechanic employees crew accounts passwords schedule"},
      {label:"Fleet / Geotab Health",href:"/admin/geotab-review/health",description:"Connection health and structured fleet coverage.",adminOnly:true,reviewOnly:true,search:"tracking gps diagnostics"},
      {label:"Device Assignments",href:"/admin/geotab-review/assignments",description:"Review Geotab device-to-unit assignments.",adminOnly:true},
      {label:"Identity & Mileage",href:"/admin/geotab-review",description:"Resolve unit identity and mileage issues.",adminOnly:true},
      {label:"Geotab Connection",href:"/admin/geotab-review/connection",description:"Geotab credentials and connection state.",adminOnly:true},
      {label:"Geotab Refresh Settings",href:"/admin/geotab-refresh",description:"Change GPS/yard/customer-zone refresh timing and run manual updates.",adminOnly:true,search:"city state minutes hours frequency schedule location"},
    ],
  },
  {
    title:"Billing Setup",
    description:"Customers, billing rates, and invoice configuration.",
    links:[
      {label:"Customers & Rates",href:"/invoices?view=settings",description:"Customer records, labor rates, markups and invoice settings.",search:"billing price charges hourly"},

    ],
  },
  {
    title:"Advanced Admin",
    description:"Occasional administrative and data-maintenance tools.",
    links:[
      {label:"Duplicate Units",href:"/admin/equipment-merge",description:"Review and merge duplicate equipment records.",adminOnly:true,highRisk:true},
      {label:"History Import",href:"/admin/history-import",description:"Import historical maintenance and repair records.",adminOnly:true,highRisk:true},
      {label:"Go-Live Cutover",href:"/admin/go-live-cutover",description:"Production cutover and deployment checks.",adminOnly:true,highRisk:true},
    ],
  },
];

export default function SetupCenterPage(){
  const[user,setUser]=useState<User|null>(null);
  const[message,setMessage]=useState("");
  const[search,setSearch]=useState("");
  const[area,setArea]=useState("all");

  useEffect(()=>{
    void fetch("/api/auth/me",{cache:"no-store"})
      .then(async response=>{
        if(response.status===401){window.location.assign("/login?returnTo=/setup-center");return null;}
        const payload=await response.json() as{user?:User;error?:string};
        if(!response.ok||!payload.user)throw new Error(payload.error||"Setup could not be loaded.");
        if(payload.user.role!=="manager"&&payload.user.role!=="admin")throw new Error("Setup requires manager or admin access.");
        return payload.user;
      })
      .then(result=>{if(result)setUser(result);})
      .catch(error=>setMessage(error instanceof Error?error.message:"Setup could not be loaded."));
  },[]);

  // This is a directory, not a second copy of the settings. The original pages
  // remain the single source of truth for both editing and history.
  const allowedGroups=useMemo(()=>{
    const seen=new Set<string>();
    return groups.map(group=>({
      ...group,
      links:group.links.filter(link=>{
        if(link.adminOnly&&user?.role!=="admin")return false;
        if(seen.has(link.href))return false;
        seen.add(link.href);
        return true;
      }),
    })).filter(group=>group.links.length>0);
  },[user?.role]);
  const allCount=useMemo(()=>allowedGroups.reduce((total,group)=>total+group.links.length,0),[allowedGroups]);

  const visibleGroups=useMemo(()=>{
    const words=search.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return allowedGroups.filter(group=>area==="all"||group.title===area).map(group=>({
      ...group,
      links:group.links.filter(link=>{
        if(!words.length)return true;
        const text=[link.label,link.description,link.search||""].join(" ").toLocaleLowerCase();
        return words.every(word=>text.includes(word));
      }),
    })).filter(group=>group.links.length>0);
  },[allowedGroups,search,area]);
  const visibleCount=visibleGroups.reduce((total,group)=>total+group.links.length,0);

  return <main style={page}>
    <header style={header}>
      <div>
        <p style={eyebrow}>NORTHERN MAINTENANCE · SELF-SERVICE</p>
        <h1 style={h1}>Setup Home</h1>
        <p style={subtitle}>One place to find and change the settings you already own. Search for what you want to do, then open its existing management screen. No duplicate settings or extra copies of your data.</p>
      </div>
      {user&&<span style={rolePill}>{user.role==="admin"?"Administrator":"Manager"} setup</span>}
    </header>

    {message&&<div role="alert" style={notice}>{message}</div>}
    {!user&&!message&&<div style={loading}>Loading setup…</div>}

    {user&&<>
      <section style={searchPanel} aria-label="Find settings">
        <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap",alignItems:"center"}}>
          <div>
            <h2 style={{margin:0,fontSize:18,color:"#173f37"}}>What do you want to change?</h2>
            <p style={{margin:"5px 0 0",fontSize:12,color:"#68746f"}}>Search by a job, a setting, or a part of the system.</p>
          </div>
          <span style={countPill} role="status" aria-live="polite">{visibleCount} of {allCount} existing controls</span>
        </div>
        <div style={searchControls}>
          <div style={{position:"relative",flex:"2 1 290px"}}>
            <label htmlFor="setup-search" style={fieldLabel}>Find a setting</label>
            <input id="setup-search" type="search" value={search} onChange={event=>setSearch(event.target.value)}
              placeholder="Try: annual warning, tune-up, inventory, texting, shifts…"
              style={searchInput} autoComplete="off"/>
          </div>
          <div style={{flex:"1 1 210px"}}>
            <label htmlFor="setup-area" style={fieldLabel}>Area</label>
            <select id="setup-area" value={area} onChange={event=>setArea(event.target.value)} style={searchInput}>
              <option value="all">All areas</option>
              {allowedGroups.map(group=><option value={group.title} key={group.title}>{group.title}</option>)}
            </select>
          </div>
          {(search||area!=="all")&&<button type="button" style={clearButton}
             onClick={()=>{setSearch("");setArea("all");}}>Clear filters</button>}
        </div>
        <div style={quickSearches}>
          <span style={{fontSize:11,color:"#68746f",fontWeight:700}}>Common searches:</span>
          {["PM","Tune-Up","Annual","Texting","Shift","Geotab"].map(term=>
            <button type="button" key={term} onClick={()=>{setSearch(term);setArea("all");}}
              style={{...quickButton,background:search===term?"#e5eee9":"#fff"}}>{term}</button>)}
        </div>
      </section>

      {visibleCount===0&&<section style={{...searchPanel,marginTop:15}}>
        <strong>No matching settings found.</strong>
        <p style={{color:"#68746f",margin:"6px 0 13px",fontSize:13}}>Try fewer words or another area. If you can't find a control, that feature may not be user-configurable yet.</p>
        <button type="button" style={clearButton} onClick={()=>{setSearch("");setArea("all");}}>Show all settings</button>
      </section>}

      <section style={grid} aria-label="Settings areas">
        {visibleGroups.map(group=><article key={group.title} style={card}>
          <div>
            <div style={{display:"flex",alignItems:"center",gap:10,justifyContent:"space-between"}}>
              <h2 style={title}>{group.title}</h2>
              <span style={sectionCount}>{group.links.length}</span>
            </div>
            <p style={description}>{group.description}</p>
          </div>
          <div style={linkList}>
            {group.links.map(link=><a key={link.href} href={link.href} style={linkRow}>
              <span style={{minWidth:0}}>
                <strong style={linkTitle}>{link.label}</strong>
                <small style={linkDescription}>{link.description}</small>
                {link.highRisk&&<small style={{...linkDescription,color:"#95521f",marginTop:5}}>Advanced · review carefully before saving</small>}
              </span>
              <span style={{display:"flex",alignItems:"center",gap:5,flexShrink:0}}>
                <span style={openAction}>{link.reviewOnly?"View":"Manage"}</span>
                <b aria-hidden="true" style={arrow}>›</b>
              </span>
            </a>)}
          </div>
        </article>)}
      </section>
      <p style={bottomNote}>All links open the existing screens. Settings are saved in those original workflows, and current permission checks remain in effect. Adding entirely new software behavior may still require development.</p>
    </>}
  </main>;
}

const page={minHeight:"100vh",background:"#f4f6f4",padding:"clamp(16px,3vw,38px) clamp(16px,3vw,34px) 100px",color:"#1b2421"} as const;
const header={display:"flex",justifyContent:"space-between",alignItems:"flex-end",gap:18,flexWrap:"wrap" as const} as const;
const eyebrow={margin:0,color:"#2f6f60",fontSize:11,fontWeight:950,letterSpacing:".14em"} as const;
const h1={margin:"7px 0 5px",fontSize:34,color:"#173f37"} as const;
const subtitle={margin:0,maxWidth:760,color:"#68746f",fontSize:13,lineHeight:1.5} as const;
const rolePill={padding:"7px 11px",borderRadius:999,background:"#e7efeb",color:"#2f6f60",fontSize:11,fontWeight:900,textTransform:"uppercase" as const,letterSpacing:".05em"} as const;
const notice={marginTop:16,padding:12,border:"1px solid #efc16c",borderRadius:9,background:"#fff8e6",fontWeight:750} as const;
const loading={marginTop:18,padding:22,border:"1px solid #d7ded9",borderRadius:12,background:"white",color:"#68746f"} as const;
const grid={marginTop:20,display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,320px),1fr))",gap:16,alignItems:"start"} as const;
const card={background:"white",border:"1px solid #d7ded9",borderRadius:13,padding:18,boxShadow:"0 5px 22px rgba(19,37,55,.05)",display:"grid",gap:14} as const;
const title={margin:0,fontSize:20,color:"#173f37"} as const;
const description={margin:"5px 0 0",color:"#68746f",fontSize:12,lineHeight:1.45} as const;
const linkList={display:"grid",gap:7} as const;
const linkRow={display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,padding:"10px 11px",border:"1px solid #dce3df",borderRadius:9,background:"#fbfcfb",textDecoration:"none",color:"#24312c"} as const;
const linkTitle={display:"block",fontSize:13} as const;
const linkDescription={display:"block",marginTop:3,color:"#748079",fontSize:10,lineHeight:1.35} as const;
const arrow={fontSize:22,color:"#748079",lineHeight:1} as const;

const searchPanel={background:"#fff",border:"1px solid #d7ded9",borderRadius:14,padding:"18px 20px",marginTop:22,maxWidth:1320} as const;
const searchControls={display:"flex",gap:12,alignItems:"flex-end",flexWrap:"wrap" as const,marginTop:15} as const;
const fieldLabel={display:"block",fontSize:12,fontWeight:800,color:"#314b3c",marginBottom:6} as const;
const searchInput={width:"100%",boxSizing:"border-box" as const,minHeight:44,padding:"10px 12px",borderRadius:9,border:"1px solid #aebfb4",background:"#fff",fontSize:14,color:"#1b2421"} as const;
const clearButton={minHeight:43,padding:"9px 14px",border:"1px solid #adc0b6",borderRadius:9,background:"#f6faf8",color:"#234e3e",cursor:"pointer",fontWeight:800} as const;
const quickSearches={display:"flex",alignItems:"center",flexWrap:"wrap" as const,gap:7,marginTop:14} as const;
const quickButton={padding:"5px 10px",borderRadius:999,border:"1px solid #c8d8cd",color:"#315644",cursor:"pointer",fontSize:12,fontWeight:750} as const;
const countPill={background:"#eaf1ec",color:"#315644",padding:"7px 11px",borderRadius:999,fontSize:12,fontWeight:800} as const;
const sectionCount={background:"#edf4ef",color:"#315644",padding:"4px 9px",borderRadius:99,fontSize:11,fontWeight:850} as const;
const openAction={color:"#366b51",fontSize:11,fontWeight:800} as const;
const bottomNote={color:"#637269",fontSize:12,lineHeight:1.6,maxWidth:1000,marginTop:24} as const;
