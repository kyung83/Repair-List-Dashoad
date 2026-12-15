"use client";
import {useCallback,useEffect,useRef,useState} from "react";

type Detector={detect:(source:HTMLVideoElement)=>Promise<Array<{rawValue?:string}>>};
type DetectorClass=new (options?:{formats?:string[]})=>Detector;
type ScannerControls={stop:()=>void};
type Props={disabled?:boolean;onScan:(value:string)=>void};
const preferredFormats=["code_39","code_128","ean_13","ean_8","upc_a","upc_e","qr_code"];

export default function PartBarcodeScanner({disabled=false,onScan}:Props){
  const [open,setOpen]=useState(false);
  const [cameraMessage,setCameraMessage]=useState("");
  const [entry,setEntry]=useState("");
  const videoRef=useRef<HTMLVideoElement|null>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const timerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  const scannerControlsRef=useRef<ScannerControls|null>(null);
  const sessionRef=useRef(0);
  const runningRef=useRef(false);
  const scanRef=useRef(onScan);
  scanRef.current=onScan;

  const stop=useCallback(()=>{
    sessionRef.current++;
    runningRef.current=false;
    if(timerRef.current){clearTimeout(timerRef.current);timerRef.current=null;}
    scannerControlsRef.current?.stop();
    scannerControlsRef.current=null;
    streamRef.current?.getTracks().forEach(track=>track.stop());
    streamRef.current=null;
    if(videoRef.current){videoRef.current.pause();videoRef.current.srcObject=null;}
    setOpen(false);
  },[]);

  useEffect(()=>()=>{sessionRef.current++;runningRef.current=false;
    if(timerRef.current)clearTimeout(timerRef.current);
    scannerControlsRef.current?.stop();
    streamRef.current?.getTracks().forEach(track=>track.stop());
  },[]);
  useEffect(()=>{if(disabled)stop();},[disabled,stop]);

  function completeScan(rawValue:string){
    const value=rawValue.trim();
    if(!value||!runningRef.current)return;
    stop();
    setEntry("");
    setCameraMessage("");
    // As before, scanning only selects the part; a technician confirms Apply Part.
    scanRef.current(value);
  }

  // Safari on iPhone and iPad normally has no native BarcodeDetector.
  // Use a lazily-loaded, bundled ZXing decoder on the SAME camera stream instead
  // of rejecting the camera or sending photos/barcodes to an external service.
  async function startSoftwareDecoder(stream:MediaStream,video:HTMLVideoElement,session:number){
    const [{BrowserMultiFormatReader},{BarcodeFormat,DecodeHintType}]=await Promise.all([
      import("@zxing/browser"),import("@zxing/library"),
    ]);
    if(sessionRef.current!==session||!runningRef.current)return;
    const hints=new Map<import("@zxing/library").DecodeHintType,import("@zxing/library").BarcodeFormat[]>();
    hints.set(DecodeHintType.POSSIBLE_FORMATS,[
      BarcodeFormat.CODE_39,BarcodeFormat.CODE_128,BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,BarcodeFormat.UPC_A,BarcodeFormat.UPC_E,BarcodeFormat.QR_CODE,
    ]);
    const reader=new BrowserMultiFormatReader(hints,{delayBetweenScanAttempts:260});
    const controls=await reader.decodeFromStream(stream,video,(result)=>{
      if(sessionRef.current!==session||!runningRef.current||!result)return;
      completeScan(result.getText());
    });
    // The technician may have pressed Stop while the decoder was loading.
    if(sessionRef.current!==session||!runningRef.current)controls.stop();
    else scannerControlsRef.current=controls;
  }

  async function start(){
    if(disabled||runningRef.current)return;
    setCameraMessage("");
    if(!navigator.mediaDevices?.getUserMedia){
      setCameraMessage("This browser cannot open the camera. Use a Bluetooth/USB scanner or type the label code.");
      return;
    }
    const session=++sessionRef.current;
    runningRef.current=true;
    setOpen(true);
    try{
      const stream=await navigator.mediaDevices.getUserMedia({
        audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}},
      });
      if(sessionRef.current!==session||!runningRef.current){
        stream.getTracks().forEach(track=>track.stop());
        return;
      }
      streamRef.current=stream;
      // Ensure React has mounted the inline video preview on fast camera starts.
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      const video=videoRef.current;
      if(!video)throw new Error("Camera preview could not open. Try again.");
      video.srcObject=stream;
      await video.play();
      if(sessionRef.current!==session||!runningRef.current)return;

      const detectorAPI=(window as unknown as {BarcodeDetector?:DetectorClass}).BarcodeDetector;
      if(!detectorAPI){
        await startSoftwareDecoder(stream,video,session);
        return;
      }

      let detector:Detector;
      try{detector=new detectorAPI({formats:preferredFormats});}
      catch{
        try{detector=new detectorAPI();}
        catch{await startSoftwareDecoder(stream,video,session);return;}
      }
      const loop=async()=>{
        if(sessionRef.current!==session||!runningRef.current)return;
        try{
          if(video.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA){
            const found=await detector.detect(video);
            const value=found.map(item=>String(item.rawValue??"").trim()).find(Boolean);
            if(value){completeScan(value);return;}
          }
        }catch{
          // Some browsers expose BarcodeDetector but cannot decode video frames.
          // Fall back to software decoding without opening the camera twice.
          try{await startSoftwareDecoder(stream,video,session);}
          catch(error){
            if(sessionRef.current===session){
              stop();
              setCameraMessage(error instanceof Error?error.message:"Camera could not read barcodes. Use a scanner or enter the code.");
            }
          }
          return;
        }
        if(sessionRef.current===session&&runningRef.current)
          timerRef.current=setTimeout(()=>void loop(),300);
      };
      void loop();
    }catch(error){
      if(sessionRef.current!==session)return;
      stop();
      const name=error instanceof Error?error.name:"";
      setCameraMessage(name==="NotAllowedError"
        ?"Camera permission was denied. Allow camera access for Northern Maintenance in browser settings, then try again."
        :error instanceof Error?error.message:"Unable to open the camera. Check browser permissions.");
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
    {open&&<div>
      <video ref={videoRef} playsInline muted autoPlay
        aria-label="Camera preview for scanning part barcode"
        style={{width:"100%",maxHeight:280,objectFit:"cover",background:"#142621",borderRadius:8}}/>
      <span style={{fontSize:12,color:"#205647",fontWeight:700}}>Hold the barcode steady in the camera view. Scan finds the part; it will not use inventory.</span>
    </div>}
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
