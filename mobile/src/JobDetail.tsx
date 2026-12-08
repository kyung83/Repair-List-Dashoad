import React,{useEffect,useState} from 'react';
import {Image,ScrollView,Text,View} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import {File} from 'expo-file-system';
import {Button,Card,Empty,Field,Sheet,Tag,c,s} from './ui';
import {elapsed,isComplete,isManager,positiveQuantity} from './model';
import {photoSource,liveMode} from './api';
import type {Board,Job,Result,Review,Shop,User} from './types';

export type Call=<T=Result>(path:string,options?:{method?:string;body?:unknown;raw?:Blob;contentType?:string})=>Promise<T>;
export type Run=(path:string,body:unknown,message:string)=>Promise<Result|null>;
export function JobDetail({job,user,shop,board,call,run,busy,writable,revision,addPracticePhoto,onBack}:{job:Job;user:User;shop:Shop|null;board:Board|null;call:Call;run:Run;busy:boolean;writable:boolean;revision:number;addPracticePhoto?:(id:string,uri:string,note:string)=>void;onBack:()=>void}){
  const[review,setReview]=useState<Review|null>(null),[photos,setPhotos]=useState<{id:number;url:string;note:string}[]>([]),[error,setError]=useState('');
  const[form,setForm]=useState<'note'|'request'|'lookup'|'photo'|'assignTechnician'|'wrong'|'finish'|null>(null),[text,setText]=useState(''),[quantity,setQuantity]=useState('1'),[localBusy,setLocalBusy]=useState(false),[now,setNow]=useState(Date.now());
  const[pendingWrong,setPendingWrong]=useState<{partId:number;partNumber:string;quantity:number;requestId?:number}|null>(null);
  const disabled=busy||localBusy||!writable;
  const owned=user.technicianId!==null&&(job.technicianId===user.technicianId||job.teamIds?.includes(user.technicianId));
  const active=shop?.activeTimer?.repairId===job.id;
  const canWork=owned&&!isComplete(job.status);
  useEffect(()=>{let mounted=true;setError('');void Promise.all([call<Review>('/review?repairId='+encodeURIComponent(job.id)),call<{photos:{id:number;url:string;note:string}[]}>('/photos?repairId='+encodeURIComponent(job.id))]).then(([r,p])=>{if(mounted){setReview(r);setPhotos(p.photos??[])}}).catch(e=>{if(mounted)setError(e instanceof Error?e.message:'Job details could not be loaded.')});return()=>{mounted=false}},[job.id,revision,call]);
  useEffect(()=>{const id=setInterval(()=>setNow(Date.now()),15000);return()=>clearInterval(id)},[]);
  function open(kind:typeof form){setText('');setQuantity('1');setError('');setForm(kind)}
  async function save(path:string,body:unknown,message:string){const result=await run(path,body,message);if(result)setForm(null);else setError('This change was not confirmed. Check the message above and try again.');return result}
  function reportWrong(part:{partId:number;partNumber:string;quantity:number},requestId?:number){
    setPendingWrong({...part,requestId});setError('');setForm('wrong');
  }
  async function takePhoto(camera:boolean){
    setLocalBusy(true);setError('');
    try{
      if(camera){const permission=await ImagePicker.requestCameraPermissionsAsync();if(!permission.granted)throw Error('Camera permission is needed to take a photo. You can choose an existing photo instead.');}
      const image=await (camera?ImagePicker.launchCameraAsync({mediaTypes:['images'],quality:.8}):ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],quality:.8}));
      if(image.canceled)return;
      const asset=image.assets[0];const resized=await ImageManipulator.manipulateAsync(asset.uri,asset.width>1600?[{resize:{width:1600}}]:[],{compress:.75,format:ImageManipulator.SaveFormat.JPEG});
      if(addPracticePhoto){addPracticePhoto(job.id,resized.uri,text);setPhotos(p=>[...p,{id:Date.now(),url:resized.uri,note:text}]);setForm(null);return}
      const blob=new File(resized.uri);if(blob.size>10*1024*1024)throw Error('Photo is too large. Choose a smaller photo.');
      await call('/photos?raw=1&repairId='+encodeURIComponent(job.id)+'&fileName=repair-photo.jpg&note='+encodeURIComponent(text),{method:'POST',raw:blob,contentType:'image/jpeg'});
      const result=await call<{photos:typeof photos}>('/photos?repairId='+encodeURIComponent(job.id));setPhotos(result.photos);setForm(null);
    }catch(e){setError(e instanceof Error?e.message:'Photo could not be uploaded.')}finally{setLocalBusy(false)}
  }
  const ready=(review?.requests??[]).filter(r=>r.status==='open'&&r.remainingQuantity>0);
  const matches=(shop?.parts??[]).filter(p=>text.trim()&&`${p.partNumber} ${p.description}`.toLowerCase().includes(text.trim().toLowerCase())).slice(0,8);
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
    <View style={s.row}><Button label="‹ All jobs" kind="secondary" onPress={onBack}/><Tag text={job.equipmentType??'SHOP JOB'}/>{job.outOfService&&<Tag text="OUT OF SERVICE" danger/>}</View>
    <View><Text style={s.eyebrow}>UNIT {job.unit}</Text><Text style={[s.h1,{marginTop:8}]}>{job.issue}</Text><Text style={[s.body,{marginTop:10}]}>{job.assignedTo||'Unassigned'} · {job.location||'Shop'}</Text></View>
    <View style={s.row}><Tag text={job.status.toUpperCase()} danger={job.outOfService}/>{active&&shop?.activeTimer&&<Text style={{fontSize:24,fontWeight:'800',color:c.green}}>{elapsed(shop.activeTimer.startedAt,now)} <Text style={s.small}>RUNNING</Text></Text>}</View>
    {error&&<View accessibilityRole="alert" style={s.banner}><Text style={s.bannerText}>{error}</Text></View>}
    {job.driverDvirNotes&&<Card><Text style={s.eyebrow}>DRIVER NOTES</Text><Text style={s.body}>{job.driverDvirNotes}</Text></Card>}
    {canWork&&<Card><Text style={s.h3}>Work on this job</Text>{!active?<Button label={shop?.activeTimer?'Save current labor & switch here':'Start labor'} disabled={disabled} onPress={()=>void save('/shop',{action:shop?.activeTimer?'switchRepair':'startUnit',repairId:job.id},'Labor started on this job.')}/>:<>
      <Text style={s.small}>Done working saves your labor. Repaired goes through the same completion checks as the dashboard.</Text>
      <Button label="Done working · Save labor" kind="secondary" disabled={disabled} onPress={()=>void save('/shop',{action:'doneUnit',repairId:job.id},'Labor saved.')}/>
      <Button label="Waiting on part" kind="secondary" disabled={disabled} onPress={()=>void save('/shop',{action:'repairOutcome',repairId:job.id,outcome:'waiting_part'},'Job moved to Waiting on Part.')}/>
      <Button label="Repaired" disabled={disabled} onPress={()=>open('finish')}/>
    </>}</Card>}
    {isManager(user)&&<Card><Text style={s.h3}>Manager controls</Text><Button label="Assign technician" kind="secondary" disabled={disabled} onPress={()=>open('assignTechnician')}/><View style={s.row}>{[1,2,3].map(priority=><Button key={priority} label={priority===1?'Critical':priority===2?'Normal':'Low'} kind={String(priority)===String(job.priority)?'primary':'secondary'} disabled={disabled} onPress={()=>void save('/board',{action:'setPriority',repairId:job.id,priority},'Priority updated.')}/>)}</View></Card>}
    <Card><View style={s.between}><Text style={s.h3}>Repair notes</Text>{canWork&&<Button label="Add note" kind="secondary" disabled={disabled} onPress={()=>open('note')}/>}</View>{review?.notes.length?review.notes.map(note=><View key={note.id} style={{gap:5}}><Text style={[s.body,{color:c.ink}]}>{note.detail}</Text><Text style={s.small}>{note.technician}</Text></View>):<Text style={s.body}>No notes recorded yet.</Text>}</Card>
    <Card><Text style={s.h3}>Parts on this job</Text><View style={s.row}>{canWork&&<><Button label="Find / use a part" kind="secondary" disabled={disabled} onPress={()=>open('lookup')}/><Button label="Request a part" kind="secondary" disabled={disabled} onPress={()=>open('request')}/></>}</View>
      {(review?.parts??[]).map(part=><View key={part.partId} style={{gap:8,paddingTop:10,borderTopWidth:1,borderColor:c.line}}><Text style={s.h3}>{part.partNumber} × {part.quantity}</Text><Text style={s.body}>{part.description}</Text><Button label="Wrong part" kind="danger" disabled={disabled||!review?.canCorrect} onPress={()=>reportWrong(part)}/></View>)}
      {!review?.parts.length&&<Text style={s.body}>No parts applied yet.</Text>}
      {ready.map(line=><View key={line.id} style={{gap:9,paddingTop:12,borderTopWidth:1,borderColor:c.line}}><Tag text={line.reservedQuantity>0?'READY FOR THIS JOB':'WAITING ON PART'}/><Text style={s.h3}>{line.partNumber}</Text><Text style={s.body}>{line.reservedQuantity} ready · {line.shortageQuantity} awaiting</Text>{line.reservedQuantity>0&&<View style={s.row}><Button label="Use ready part" disabled={disabled||!canWork} onPress={()=>void save('/shop',{action:'useReservedPart',repairId:job.id,requestId:line.id,quantity:line.reservedQuantity},'Ready part applied to this job.')}/><Button label="Wrong part" kind="danger" disabled={disabled||!review?.canCorrect} onPress={()=>reportWrong({partId:line.partId,partNumber:line.partNumber,quantity:line.reservedQuantity},line.id)}/></View>}</View>)}
      {(review?.unmatchedRequests??[]).map(line=><View key={line.id} style={{gap:5}}><Text style={s.body}>{line.requestedText} × {line.requestedQuantity}</Text><Tag text={line.status!=='open'?line.status.toUpperCase():line.orderedAt?`ORDERED · ${line.dealerName??'Dealer'} · ${line.dealerPartNumber||'Part # pending'}`:'REQUESTED FROM PARTS DESK'}/></View>)}
    </Card>
    <Card><View style={s.between}><Text style={s.h3}>Repair photos</Text><Button label="Add photo" kind="secondary" disabled={disabled||isComplete(job.status)} onPress={()=>open('photo')}/></View><Text style={s.small}>Photos stay with this job. Choose a photo or use the camera.</Text><View style={s.row}>{photos.map(photo=><View key={photo.id} style={{gap:5}}><Image accessibilityLabel={photo.note||'Repair photo'} source={liveMode?photoSource(photo.url):{uri:photo.url}} style={{width:140,height:140,borderRadius:12}}/>{Boolean(photo.note)&&<Text style={[s.small,{maxWidth:140}]}>{photo.note}</Text>}</View>)}</View></Card>
    {form&&<Sheet title={form==='note'?'Add repair note':form==='request'?'Request a part':form==='lookup'?'Find a part':form==='photo'?'Add repair photo':form==='wrong'?'Report wrong part':form==='finish'?'Finish this repair?':'Assign technician'} onClose={()=>setForm(null)} busy={busy||localBusy}>
      <Text style={s.small}>Unit {job.unit} · {job.issue}</Text>{error&&<Text accessibilityRole="alert" style={{color:c.red}}>{error}</Text>}
      {form==='note'&&<><Field label="Repair note" value={text} onChange={setText} multiline/><Button label="Save note" disabled={disabled||!text.trim()} onPress={()=>void save('/notes',{action:'note',repairId:job.id,note:text.trim()},'Repair note saved.')}/></>}
      {form==='request'&&<><Field label="Part description or number" placeholder="Example: water pump — dealer to identify" value={text} onChange={setText}/><Field label="Quantity" keyboard="decimal-pad" value={quantity} onChange={setQuantity}/><Button label="Send to Parts Desk" disabled={disabled||!text.trim()} onPress={()=>{try{void save('/parts/request',{repairId:job.id,requestedText:text.trim(),quantity:positiveQuantity(quantity)},'Part requested. Parts Desk has the details.')}catch(e){setError((e as Error).message)}}}/></>}
      {form==='lookup'&&<><Field label="Part number or description" value={text} onChange={setText}/><Field label="Quantity" keyboard="decimal-pad" value={quantity} onChange={setQuantity}/>{matches.map(part=><Card key={part.id}><Text style={s.h3}>{part.partNumber}</Text><Text style={s.body}>{part.description} · {part.available??part.quantityOnHand} available</Text>{part.inventoryClass==='one_time'&&<Tag text="ONE-TIME"/>}<Button label="Use / request shortage" disabled={disabled} onPress={()=>{try{const warehouse=part.warehouseStocks?.[0]?.warehouseCode;if(!warehouse)throw Error('This part has no assigned supply warehouse. Use the dashboard to select the warehouse.');void save('/shop',{action:'usePart',repairId:job.id,partId:part.id,quantity:positiveQuantity(quantity),warehouseCode:warehouse,operationKey:`mobile-part:${job.id}:${Date.now()}:${Math.random().toString(36).slice(2)}`},'Part action confirmed.')}catch(e){setError((e as Error).message)}}}/></Card>)}{text&&!matches.length&&<Empty title="No catalog match" detail="Use Request a part to send this description to Parts Desk."/>}</>}
      {form==='photo'&&<><Field label="Photo note (optional)" value={text} onChange={setText}/><Button label={localBusy?'Saving photo…':'Take a photo'} disabled={disabled} onPress={()=>void takePhoto(true)}/><Button label="Choose existing photo" kind="secondary" disabled={disabled} onPress={()=>void takePhoto(false)}/></>}
      {form==='assignTechnician'&&<>{(board?.technicians??[]).map(tech=><Button key={tech.id} label={tech.name} disabled={disabled} onPress={()=>void save('/board',{action:'assignTechnician',repairId:job.id,technicianId:tech.id},'Technician assigned.')}/>)}</>}
      {form==='wrong'&&pendingWrong&&<><Text style={s.h3}>{pendingWrong.quantity} × {pendingWrong.partNumber}</Text><Text style={s.body}>The part will be held for dealer return and a replacement will be requested. Any applied quantity will be removed from this job&apos;s parts charge.</Text><Button label="Report wrong part" kind="danger" disabled={disabled} onPress={()=>void save('/parts/wrong',{action:'wrongPart',repairId:job.id,partId:pendingWrong.partId,requestId:pendingWrong.requestId,operationKey:`mobile-wrong:${job.id}:${Date.now()}:${Math.random().toString(36).slice(2)}`},'Wrong part reported. Parts Desk has the return and replacement request.')}/></>}
      {form==='finish'&&<><Text style={s.body}>Review the parts, photos and notes first. Required inspections must be completed in the dashboard during this trial.</Text><Button label="Finish repair" disabled={disabled} onPress={()=>void save('/shop',{action:'repairOutcome',repairId:job.id,outcome:'repaired'},'Repair completed.')}/></>}
    </Sheet>}
  </ScrollView>;
}
