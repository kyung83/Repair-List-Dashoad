"use client";

import {useEffect,useMemo,useState,type CSSProperties} from "react";
import {getAssignedYard} from "@/lib/client-assigned-yard";
import {code39Bars,partBarcodeValue} from "@/lib/part-barcode.js";
import {compareLabelPlacement,labelPrintBatch} from "@/lib/part-label-print-order.js";

type Stock={warehouseCode:string;warehouseName:string;binLocation?:string;warehouseStatus?:string;quantityOnHand:number};
type Part={id:number;partNumber:string;description:string;warehouseStocks?:Stock[];warehouseStatuses?:Record<string,string>;active?:boolean};
type Warehouse={code:string;name:string};
type Inventory={parts:Part[];warehouses:Warehouse[];error?:string};
type Format="thermal-small"|"thermal-large"|"sheet";
const formats:Record<Format,{name:string;width:string;height:string}> = {
  "thermal-small":{name:'2.25 × 1.25 in · thermal',width:'2.25in',height:'1.25in'},
  "thermal-large":{name:'3 × 2 in · thermal',width:'3in',height:'2in'},
  sheet:{name:'30 labels · Avery 5160 / letter (3 × 10)',width:'2.625in',height:'1in'},
};
const button:CSSProperties={border:"1px solid #265948",borderRadius:9,padding:"9px 12px",cursor:"pointer",fontWeight:800,color:"#205947",background:"white"};
const field:CSSProperties={padding:"10px 11px",fontSize:14,border:"1px solid #adc1b5",borderRadius:9,background:"white",maxWidth:"100%",boxSizing:"border-box"};
const keyFor=(partId:number,warehouse:string)=>`${partId}:${warehouse}`;

// Compress familiar bin names on the physical label only; inventory values stay unchanged.
// E.g. "Row 3 / Shelf TOP" becomes "R3-TOP" to fit a 2.25in thermal label.
function compactLabelBin(value:string){
 return value.replace(/\bRow\s+([A-Za-z0-9]+)\b/gi,"R$1")
  .replace(/\bShelf\s+/gi,"")
  .replace(/\s*\/\s*/g,"-")
  .replace(/\s+/g," ").trim();
}

function Code39({value}:{value:string}){
 const code=code39Bars(value);
 return <svg role="img" aria-label={`Code 39 barcode for ${value}`} viewBox={`0 0 ${code.width} 45`}
   preserveAspectRatio="none" style={{display:"block",width:"100%",height:"100%"}} xmlns="http://www.w3.org/2000/svg">
   <rect x={0} y={0} width={code.width} height={45} fill="white"/>
   {code.bars.map((bar,index)=><rect key={index} x={bar.x} y={0} width={bar.width} height={45} fill="black"/>)}
 </svg>;
}

export default function PartBarcodeLabels(){
 const [data,setData]=useState<Inventory|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [warehouse,setWarehouse]=useState(""),[query,setQuery]=useState(""),[selected,setSelected]=useState<string[]>([]);
 const [format,setFormat]=useState<Format>("thermal-small"),[copies,setCopies]=useState(1);
 const [includeBin,setIncludeBin]=useState(true);
 const [printMode,setPrintMode]=useState<"selected"|"all">("selected");
 const [batchIndex,setBatchIndex]=useState(0);
 const [notice,setNotice]=useState("");

 useEffect(()=>{
  let live=true;
  const params=new URLSearchParams(window.location.search);
  const requested=(params.get("warehouse")||"").trim().toUpperCase();
  const requestedPart=Number(params.get("partId")||0);
  try{
   const saved=window.localStorage.getItem("northern-part-label-format") as Format|null;
   if(saved&&formats[saved])setFormat(saved);
  }catch{/* browser preferences optional */}
  void Promise.all([
   fetch("/api/inventory?status=active",{cache:"no-store"}).then(async res=>{
    const payload=await res.json() as Inventory;
    if(!res.ok)throw new Error(payload.error||"Inventory could not be loaded.");
    return payload;
   }),
   getAssignedYard().catch(()=>({warehouseCode:""})),
  ]).then(([inventory,assignment])=>{
   if(!live)return;
   setData(inventory);
   const selectedPart=inventory.parts.find(part=>part.id===requestedPart);
   const availablePartStock=selectedPart?.warehouseStocks?.find(stock=>
     (selectedPart.warehouseStatuses?.[stock.warehouseCode]??stock.warehouseStatus??"active")==="active");
   const chosen=inventory.warehouses.some(item=>item.code===requested)?requested
    :availablePartStock?.warehouseCode&&inventory.warehouses.some(item=>item.code===availablePartStock.warehouseCode)?availablePartStock.warehouseCode
    :inventory.warehouses.some(item=>item.code===assignment.warehouseCode)?assignment.warehouseCode
    :(inventory.warehouses[0]?.code||"");
   setWarehouse(chosen);
   if(Number.isSafeInteger(requestedPart)&&requestedPart>0&&selectedPart?.warehouseStocks?.some(stock=>
     stock.warehouseCode===chosen &&
     (selectedPart.warehouseStatuses?.[chosen]??stock.warehouseStatus??"active")==="active"))
     setSelected([keyFor(requestedPart,chosen)]);
  }).catch(e=>{if(live)setError(e instanceof Error?e.message:"Unable to load inventory.");})
   .finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;};
 },[]);

 // A warehouse can have multiple stock variants for one catalog part.
 // Print one stable part label per warehouse, not one accidental duplicate for
 // every stock variant. Combine all recorded bin locations for context.
 const rows=useMemo(()=>{
   if(!data)return [];
   const unique:Array<{part:Part;stock:Stock;key:string}>=[];
   for(const part of data.parts){
     const stocks=(part.warehouseStocks??[]).filter(stock=>stock.warehouseCode===warehouse&&
       (part.warehouseStatuses?.[warehouse]??stock.warehouseStatus??"active")==="active");
     if(!stocks.length)continue;
     const bins=[...new Set(stocks.flatMap(stock=>String(stock.binLocation||"").split(/\r?\n/)
       .map(value=>value.trim()).filter(Boolean)))];
     unique.push({part,stock:{...stocks[0],binLocation:bins.join(" / ")},
       key:keyFor(part.id,warehouse)});
   }
   return unique.sort(compareLabelPlacement);
 },[data,warehouse]);
 const filtered=useMemo(()=>rows.filter(row=>[row.part.partNumber,row.part.description,row.stock.binLocation||"",partBarcodeValue(row.part.id)]
  .join(" ").toLowerCase().includes(query.trim().toLowerCase())),[rows,query]);
 const checked=new Set(selected);
 // One-label printing still uses only checked parts. Full warehouse printing
 // is an explicit, paged mode (no 200-part selection cap or giant popup).
 // Both modes print in the same physical row/shelf order.
 const batch=labelPrintBatch(rows.length,copies,batchIndex);
 const printable=printMode==="all"
  ?rows.slice(batch.start,batch.end)
  :filtered.filter(row=>checked.has(row.key));
 const labelRows=printable.flatMap(row=>Array.from({length:copies},()=>row));
 const currentWarehouse=data?.warehouses.find(item=>item.code===warehouse);

 function toggle(key:string){setPrintMode("selected");setSelected(old=>old.includes(key)?old.filter(x=>x!==key):[...old,key]);setNotice("");}
 function prepareAllLabels(){
  setPrintMode("all");setBatchIndex(0);
  setNotice(`Ready to print ${rows.length} ${currentWarehouse?.name||warehouse} labels in row/shelf order. Use Print Batch, then Next Batch. Parts without a bin print last.`);
 }
 function selectFiltered(){
  setPrintMode("selected");
  const keys=filtered.slice(0,200).map(row=>row.key);
  setSelected(keys);
  setNotice(filtered.length>200?"Only the first 200 matching parts were selected. Narrow your search to print the rest.":`Selected ${keys.length} parts in ${currentWarehouse?.name||warehouse}.`);
 }
 function printLabels(){
  if(!printable.length){setNotice("Choose at least one part to print.");return;}
  if(labelRows.length>300){setNotice("Print up to 300 labels at once. Reduce copies or selections.");return;}
  // Print in an isolated document. Printing the dashboard itself can produce
  // blank pages because its navigation and toolbars remain in the layout.
  const printArea=document.querySelector(".barcode-print-page");
  if(!printArea){setNotice("Label preview is unavailable. Reload Inventory and try again.");return;}
  const popup=window.open("","_blank","width=900,height=720");
  if(!popup){setNotice("The browser blocked the label print window. Allow pop-ups for Northern, then try again.");return;}
  const screenStyles=`
   @media screen{
     body{padding:15px;background:#f4f6f4;}
     .barcode-print-page{display:grid!important;position:static!important;grid-template-columns:${sheet?"repeat(3,2.625in)":"repeat(2, "+formats[format].width+")"}!important;gap:10px!important;width:auto!important}
     .barcode-print-item{border:1px dashed #b3c3b7!important;background:white!important}
   }
  `;
  popup.document.open();
  popup.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"/>
    <meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>Northern Parts Barcode Labels</title><style>${printStyles}\n${screenStyles}</style></head>
    <body>${printArea.outerHTML}</body></html>`);
  popup.addEventListener("load",()=>{popup.focus();popup.print();},{once:true});
  popup.document.close();
  setNotice(`Opened ${labelRows.length} labels${printMode==="all"?` (batch ${batch.index+1} of ${batch.count}, parts ${batch.start+1}–${batch.end})`:""} for ${currentWarehouse?.name||warehouse}. Print at 100%/Actual Size, with Headers and Footers OFF.`);
 }
 function changeFormat(next:Format){setFormat(next);try{window.localStorage.setItem("northern-part-label-format",next);}catch{/* optional */}}
 const sheet=format==="sheet";
 const printStyles=`
 @page {size:${sheet?"letter":format==="thermal-large"?"3in 2in":"2.25in 1.25in"};margin:${sheet?"0.5in 0.1875in":"0in"};}
 @media screen {.barcode-print-page{display:none!important;}}
 .barcode-print-item{
   display:flex!important;flex-direction:column!important;justify-content:space-between!important;
   box-sizing:border-box!important;overflow:hidden!important;
   width:${sheet?"2.625in":formats[format].width}!important;
   height:${sheet?"1in":formats[format].height}!important;
   padding:${sheet?".045in .08in":format==="thermal-large"?".10in .14in":".06in .10in"}!important;
   border:0!important;background:white!important;color:#000!important;
   font-family:Arial,Helvetica,sans-serif!important;
 }
 .barcode-title{display:block!important;font-size:${sheet?"10.5pt":format==="thermal-large"?"18pt":"15pt"}!important;
   font-weight:900!important;line-height:1.04!important;white-space:nowrap!important;
   overflow:hidden!important;text-overflow:ellipsis!important;flex-shrink:0!important;}
 .barcode-desc{display:-webkit-box!important;-webkit-box-orient:vertical!important;-webkit-line-clamp:2!important;
   font-size:${sheet?"8pt":format==="thermal-large"?"14pt":"10.5pt"}!important;
   font-weight:800!important;line-height:1.1!important;max-height:2.2em!important;
   overflow:hidden!important;overflow-wrap:anywhere!important;white-space:normal!important;text-wrap:balance!important;min-height:0!important;}
 .barcode-code{display:block!important;width:100%!important;flex-shrink:0!important;
   height:${sheet?".23in":format==="thermal-large"?".56in":".37in"}!important;}
 .barcode-code svg{display:block!important;width:100%!important;height:100%!important;}
 .barcode-meta{display:flex!important;align-items:baseline!important;justify-content:space-between!important;
   gap:3px!important;font-size:${sheet?"6.7pt":format==="thermal-large"?"9pt":"7.2pt"}!important;
   font-weight:800!important;line-height:1.05!important;white-space:nowrap!important;flex-shrink:0!important;}
 .barcode-id{flex-shrink:0!important;}
 .barcode-location{min-width:0!important;overflow:hidden!important;text-overflow:ellipsis!important;text-align:right!important;}
 @media print {
   html,body{margin:0!important;padding:0!important;background:white!important;}
   body *{visibility:hidden!important;}
   .barcode-print-page,.barcode-print-page *{visibility:visible!important;}
   .barcode-print-page{display:${sheet?"grid":"block"}!important;position:static!important;
     width:100%!important;max-width:none!important;margin:0!important;padding:0!important;
     grid-template-columns:${sheet?"repeat(3, 2.625in)":"1fr"}!important;
     gap:${sheet?"0 .125in":"0"}!important;align-content:start!important;box-sizing:border-box!important;}
   .barcode-print-item{break-inside:avoid!important;page-break-inside:avoid!important;}
   ${!sheet?".barcode-print-item:not(:last-child){break-after:page!important;page-break-after:always!important;}":""}
 }
 `;
 return <main className="inventory-barcode-labels-root" style={{background:"#f4f7f4",minHeight:"100vh",padding:"clamp(16px,3vw,38px)",color:"#1b3229"}}>
  <a href="/inventory" style={{fontWeight:750,fontSize:13,color:"#245b45"}}>← Back to Inventory</a>
  <h1 style={{fontSize:29,margin:"16px 0 5px"}}>Print Part Barcodes</h1>
  <p style={{color:"#566c5c",maxWidth:860,lineHeight:1.5,fontSize:14}}>
    Print shelf/bin or individual part labels using the same inventory records as Inventory and My Work.
    Every label carries a permanent part ID, so changing a supplier part number won't break the barcode.
    Labels only identify parts; scanning never changes inventory until a technician confirms Apply Part.
  </p>
  {error&&<p role="alert" style={{color:"#a33b21",background:"#fff0e8",padding:12,borderRadius:8}}>{error}</p>}
  {loading&&<p>Loading existing inventory…</p>}
  {data&&<section style={{background:"white",border:"1px solid #d3dfd7",borderRadius:12,padding:16,display:"grid",gap:14,maxWidth:1000}}>
    <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
      <label style={{display:"grid",gap:5,flex:"1 1 200px",fontSize:12,fontWeight:800}}>Warehouse
        <select style={field} value={warehouse} onChange={e=>{setWarehouse(e.target.value);setSelected([]);setPrintMode("selected");setBatchIndex(0);setNotice("");}}>
          {data.warehouses.map(item=><option value={item.code} key={item.code}>{item.name}</option>)}
        </select>
      </label>
      <label style={{display:"grid",gap:5,flex:"1 1 230px",fontSize:12,fontWeight:800}}>Printer / label size
        <select style={field} value={format} onChange={e=>changeFormat(e.target.value as Format)}>
          {(Object.keys(formats) as Format[]).map(key=><option key={key} value={key}>{formats[key].name}</option>)}
        </select>
      </label>
      <label style={{display:"grid",gap:5,minWidth:110,fontSize:12,fontWeight:800}}>Copies per selected part
        <select style={field} value={copies} onChange={e=>{setCopies(Number(e.target.value));setBatchIndex(0);}}>
          {[1,2,3,5,10].map(n=><option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </div>
    <label style={{display:"flex",alignItems:"center",gap:8,fontSize:13,fontWeight:700}}>
      <input type="checkbox" checked={includeBin} onChange={e=>setIncludeBin(e.target.checked)}/> Include bin location on printed labels
    </label>
    <label style={{display:"grid",gap:5,fontSize:12,fontWeight:800}}>Find parts to label
      <input type="search" value={query} onChange={e=>{setQuery(e.target.value);setSelected([]);setPrintMode("selected");setBatchIndex(0);setNotice("");}}
        placeholder="Part number, description, bin or barcode…" style={{...field,width:"100%"}}/>
    </label>
    <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
      <button type="button" onClick={selectFiltered} style={button}>Select matching ({filtered.length})</button>
      <button type="button" onClick={()=>{setSelected([]);setPrintMode("selected");setNotice("");}} style={button}>Clear selection</button>
      <button type="button" onClick={prepareAllLabels} disabled={!rows.length} style={button}>Prepare all {rows.length} labels by bin</button>
      {printMode==="all"&&<button type="button" onClick={()=>{setPrintMode("selected");setNotice("");}} style={button}>Back to selected parts</button>}
      <button type="button" onClick={printLabels} disabled={!labelRows.length||labelRows.length>300}
        style={{...button,background:"#1f604b",color:"white",opacity:(!labelRows.length||labelRows.length>300)?0.5:1}}>
        {printMode==="all"?"Print batch "+(batch.index+1)+" of "+batch.count+" ("+labelRows.length+" labels)":"Print "+labelRows.length+" label"+(labelRows.length===1?"":"s")}
      </button>
      <strong style={{fontSize:12}}>{printMode==="all"
       ?`Warehouse ${currentWarehouse?.name||warehouse}: parts ${batch.start+1}–${batch.end} of ${rows.length}`
       :`${printable.length} parts selected`}</strong>
    </div>
    {printMode==="all"&&<div style={{display:"flex",alignItems:"center",gap:9,flexWrap:"wrap",background:"#eef5ef",padding:10,borderRadius:9}}>
      <strong style={{fontSize:13}}>Applying labels: row → shelf → part number. Unassigned bins last.</strong>
      <button type="button" style={button} disabled={batch.index===0} onClick={()=>{setBatchIndex(batch.index-1);setNotice("");}}>Previous batch</button>
      <button type="button" style={button} disabled={batch.index+1>=batch.count} onClick={()=>{setBatchIndex(batch.index+1);setNotice("");}}>Next batch</button>
    </div>}
    {notice&&<p role="status" style={{padding:10,background:"#fff8e6",borderRadius:8,margin:0}}>{notice}</p>}
    <p style={{fontSize:12,color:"#53695c",margin:0}}>
      Checked parts print in physical bin order. Prepare all labels by bin to print the entire warehouse in batches of up to 300 labels; each batch keeps the row/shelf order. Changing a search clears selected parts. A Bluetooth/USB scanner can read these labels in My Work.
      Camera scanning is also available on supported tablet browsers. Print one sample and verify with your scanner before bulk printing.
      Set the correct label paper size, 100%/Actual Size, and turn off browser Headers and Footers so dates, URLs, and page numbers do not print.
    </p>
    <div style={{maxHeight:460,overflowY:"auto",border:"1px solid #dce6e0",borderRadius:9}}>
      {filtered.slice(0,350).map(({part,stock,key})=><label key={key} style={{display:"flex",gap:12,padding:"10px 13px",borderBottom:"1px solid #edf1ee",alignItems:"center",cursor:"pointer"}}>
        <input type="checkbox" checked={checked.has(key)} onChange={()=>toggle(key)}/>
        <span style={{flex:1,minWidth:0}}>
          <strong style={{display:"block",fontSize:13}}>{part.partNumber}</strong>
          <span style={{fontSize:12,color:"#5e7166"}}>{part.description} · Bin {stock.binLocation||"not assigned"}</span>
        </span>
        <span style={{fontSize:11,fontWeight:700,whiteSpace:"nowrap"}}>{partBarcodeValue(part.id)}</span>
      </label>)}
      {filtered.length>350&&<p style={{padding:10,fontSize:12}}>Showing first 350 results. Narrow the search to select specific parts.</p>}
      {!filtered.length&&<p style={{padding:15}}>No active stocked parts match this warehouse and search.</p>}
    </div>
  </section>}
  <style>{printStyles}</style>
  <div className="barcode-print-page" aria-hidden="true">
    {labelRows.map(({part,stock},index)=><div className="barcode-print-item" key={`${part.id}-${index}`}>
      <strong className="barcode-title">{part.partNumber}</strong>
      <span className="barcode-desc">{part.description}</span>
      <div className="barcode-code"><Code39 value={partBarcodeValue(part.id)}/></div>
      <span className="barcode-meta">
        <span className="barcode-id">{partBarcodeValue(part.id)} ·</span>
        <span className="barcode-location">{stock.warehouseCode}{includeBin&&stock.binLocation?` · ${compactLabelBin(stock.binLocation.split("\n")[0])}`:""}</span>
      </span>
    </div>)}
  </div>
 </main>;
}
