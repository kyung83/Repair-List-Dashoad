"use client";
import {useCallback,useEffect,useRef,useState} from "react";

type Detector={detect:(source:HTMLVideoElement)=>Promise<Array<{rawValue?:string}>>};
type DetectorClass=new (options?:{formats?:string[]})=>Detector;
type Props={disabled?:boolean;onScan:(value:string)=>void};
const preferredFormats=["code_39","code_128","ean_13","ean_8","upc_a","upc_e","qr_code"];

export default function PartBarcodeScanner({disabled=false,onScan}:Props){
  const [open,setOpen]=useState(false);
  const [cameraMessage,setCameraMessage]=useState("");
  const [entry,setEntry]=useState("");
  const videoRef=useRef<HTMLVideoElement|null>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const timerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const runningRef=useRef(false);
  const scanRef=useRef(onScan);
  scanRef.current=onScan;

  const stop=useCallback(()=>{
    runningRef.current=false;
    if(timerRef.current){clearTimeout(timerRef.current);timerRef.current=null;}
    streamRef.current?.getTracks().forEach(track=>track.stop());
    streamRef.current=null;
    if(videoRef.current){videoRef.current.pause();videoRef.current.srcObject=null;}
    setOpen(false);
  },[]);
  useEffect(()=>()=>{runningRef.current=false;if(timerRef.current)clearTimeout(timerRef.current);
    streamRef.current?.getTracks().forEach(track=>track.stop());},[]);
  useEffect(()=>{if(disabled)stop();},[disabled,stop]);

  async function start(){
    if(disabled||runningRef.current)return;
    setCameraMessage("");
    const detectorAPI=(window as unknown as {BarcodeDetector?:DetectorClass}).BarcodeDetector;
    if(!detectorAPI){
      setCameraMessage("Camera barcode reading is not available in this browser. A Bluetooth/USB scanner or typing the label code works here.");
      return;
    }
    if(!navigator.mediaDevices?.getUserMedia){
      setCameraMessage("This device does not allow camera access. Use a Bluetooth/USB scanner or type the label code.");
      return;
    }
    setOpen(true);
    try{
      const stream=await navigator.mediaDevices.getUserMedia({
        audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}},
      });
      streamRef.current=stream;
      if(!videoRef.current){stream.getTracks().forEach(track=>track.stop());setOpen(false);return;}
      videoRef.current.srcObject=stream;
      await videoRef.current.play();
      let detector:Detector;
      try{detector=new detectorAPI({formats:preferredFormats});}
      catch{detector=new detectorAPI();}
      runningRef.current=true;
      const loop=async()=>{
        if(!runningRef.current||!videoRef.current)return;
        try{
          if(videoRef.current.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA){
            const found=await detector.detect(videoRef.current);
            const value=found.map(item=>String(item.rawValue??"").trim()).find(Boolean);
            if(value){
              stop();
              setEntry("");
              scanRef.current(value);
              return;
            }
          }
        }catch(error){
          // Some devices can read the stream but cannot decode a frame.
          setCameraMessage(error instanceof Error?error.message:"Camera could not read this barcode.");
        }
        if(runningRef.current)timerRef.current=setTimeout(()=>void loop(),300);
      };
      void loop();
    }catch(error){
      stop();
      setCameraMessage(error instanceof Error?error.message:"Unable to open the camera. Check browser permissions.");
    }
  }

  function submit(){
    const value=entry.trim();
    if(!value){setCameraMessage("Enter or scan a code first.");return;}
    setEntry("");setCameraMessage("");stop();scanRef.current(value);
  }

  return <div style={{border:"1px solid #a9c5b7",background:"#f6fbf7",borderRadius:10,padding:10,display:"grid",gap:8}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:9,flexWrap:"wrap"}}>
      <strong style={{fontSize:12,color:"#205647"}}>SCAN PART</strong>
      <button type="button" disabled={disabled} onClick={()=>open?stop():void start()}
        style={{border:0,background:open?"#8c321e":"#1d5d49",color:"white",padding:"9px 12px",borderRadius:8,fontWeight:800,cursor:"pointer"}}>
        {open?"Stop camera":"Use camera"}
      </button>
    </div>
    {open&&<video ref={videoRef} playsInline muted autoPlay
      aria-label="Camera preview for scanning part barcode"
      style={{width:"100%",maxHeight:250,objectFit:"cover",background:"#142621",borderRadius:8}}/>}
    <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
      <input type="text" aria-label="Barcode scan or manual part code" placeholder="Scan with scanner or type barcode…"
        autoComplete="off" disabled={disabled} value={entry} onChange={event=>setEntry(event.target.value)}
        onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();submit();}}}
        style={{flex:"1 1 185px",minWidth:0,border:"1px solid #b3c6bb",borderRadius:8,padding:"10px",fontSize:15}}/>
      <button type="button" disabled={disabled||!entry.trim()} onClick={submit}
        style={{padding:"9px 12px",background:"#fff",border:"1px solid #879f91",borderRadius:8,fontWeight:800,cursor:"pointer"}}>
        Find part
      </button>
    </div>
    <span style={{fontSize:11,color:"#566e60"}}>Use the printed Northern barcode, or scan an existing part number/cross-reference. Scanning finds the part; it does not subtract stock until you confirm Apply Part.</span>
    {cameraMessage&&<span role="status" style={{fontSize:12,color:"#9a431c",fontWeight:750}}>{cameraMessage}</span>}
  </div>;
}
