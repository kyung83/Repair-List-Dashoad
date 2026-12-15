"use client";
import {useCallback,useEffect,useRef,useState} from "react";

type Detector={detect:(source:HTMLVideoElement)=>Promise<Array<{rawValue?:string}>>};
type DetectorClass={
  new (options?:{formats?:string[]}):Detector;
  getSupportedFormats?:()=>Promise<string[]>;
};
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
    const makeHints=(formats:import("@zxing/library").BarcodeFormat[])=>{
      const hints=new Map<import("@zxing/library").DecodeHintType,import("@zxing/library").BarcodeFormat[]>();
      hints.set(DecodeHintType.POSSIBLE_FORMATS,formats);
      return hints;
    };
    // Most Northern inventory labels are Code 39, and many supplier labels
    // use Code 128. Decode these first instead of checking seven formats
    // on every frame. Still check EAN, UPC, and QR codes every fourth pass.
    const quickHints=makeHints([BarcodeFormat.CODE_39,BarcodeFormat.CODE_128]);
    const allHints=makeHints([
      BarcodeFormat.CODE_39,BarcodeFormat.CODE_128,BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,BarcodeFormat.UPC_A,BarcodeFormat.UPC_E,BarcodeFormat.QR_CODE,
    ]);
    const reader=new BrowserMultiFormatReader(quickHints,{delayBetweenScanAttempts:100});
    let misses=0;
    const controls=await reader.decodeFromStream(stream,video,(result,error)=>{
      if(sessionRef.current!==session||!runningRef.current)return;
      if(result){completeScan(result.getText());return;}
      if(!error)return;
      misses++;
      // 3 common-format passes followed by 1 broad-format pass.
      // Changing hints here affects the *next* frame, keeping vendor
      // barcodes usable while speeding up our printed Code 39 labels.
      reader.setHints(misses%4===3?allHints:quickHints);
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
        audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:960},height:{ideal:540}},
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

      // Android Chrome usually has a native, accelerated detector.
      // Check its actual capabilities; some versions expose the API
      // without supporting our Code 39 part labels.
      const supported=await detectorAPI.getSupportedFormats?.().catch(()=>null);
      if(sessionRef.current!==session||!runningRef.current)return;
      if(Array.isArray(supported)&&supported.length&&!supported.includes("code_39")){
        await startSoftwareDecoder(stream,video,session);
        return;
      }
      const supportedSet=Array.isArray(supported)&&supported.length?new Set(supported):null;
      const allFormats=supportedSet?preferredFormats.filter(format=>supportedSet.has(format)):preferredFormats;
      const quickFormats=allFormats.filter(format=>format==="code_39"||format==="code_128");
      let quickDetector:Detector;
      let broadDetector:Detector;
      try{
        quickDetector=new detectorAPI({formats:quickFormats.length?quickFormats:allFormats});
        broadDetector=allFormats.length>quickFormats.length
          ?new detectorAPI({formats:allFormats}):quickDetector;
      }catch{
        try{quickDetector=new detectorAPI();broadDetector=quickDetector;}
        catch{await startSoftwareDecoder(stream,video,session);return;}
      }
      let attempts=0;
      const loop=async()=>{
        if(sessionRef.current!==session||!runningRef.current)return;
        try{
          if(video.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA){
            // Prioritize Northern Code 39 and common Code 128 labels.
            // Every fourth attempt still checks all supported supplier formats.
            const detector=(++attempts%4===0)?broadDetector:quickDetector;
            const found=await detector.detect(video);
            const value=found.map(item=>String(item.rawValue??"").trim()).find(Boolean);
            if(value){completeScan(value);return;}
          }
        }catch{
          // Some Chrome devices expose BarcodeDetector but cannot decode video frames.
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
          timerRef.current=setTimeout(()=>void loop(),150);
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
      <span style={{fontSize:12,color:"#205647",fontWeight:700}}>Center the bars in the view and hold still until the part appears. The scan does not change inventory.</span>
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
