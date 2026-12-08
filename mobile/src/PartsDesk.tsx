import React,{useState} from 'react';
import {ScrollView,Text,View} from 'react-native';
import {Button,Card,Empty,Field,Sheet,Tag,s,c} from './ui';
import type {Desk,PhoneRequest,PartReturn} from './types';
import type {Run} from './JobDetail';

export function PartsDesk({desk,run,busy,writable}:{desk:Desk|null;run:Run;busy:boolean;writable:boolean}){
  const[phone,setPhone]=useState<PhoneRequest|null>(null),[returning,setReturning]=useState<PartReturn|null>(null),[dealer,setDealer]=useState(''),[partNumber,setPartNumber]=useState(''),[reference,setReference]=useState(''),[arrival,setArrival]=useState(''),[error,setError]=useState('');
  const disabled=busy||!writable;
  function editPhone(item:PhoneRequest){setPhone(item);setDealer(item.dealerName??'');setPartNumber(item.dealerPartNumber??'');setReference(item.orderReference??'');setArrival(item.expectedArrival??'');setError('')}
  async function savePhone(){
    if(!dealer.trim()){setError('Enter the dealer you called.');return}
    const result=await run('/parts-desk',{action:'phoneOrder',requestId:phone?.id,dealerName:dealer.trim(),partNumber:partNumber.trim(),reference:reference.trim(),expectedArrival:arrival.trim()},partNumber.trim()?'Order details saved.':'Ordered by phone. The dealer part number can be added later.');
    if(result)setPhone(null);else setError('Order was not confirmed. Check the message above before trying again.');
  }
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
    <View><Text style={s.eyebrow}>PARTS OPERATIONS</Text><Text style={s.h1}>Parts Desk</Text><Text style={s.body}>See who ordered it, what is ready, and what needs to go back.</Text></View>
    <View style={s.row}><Card><Text style={s.h1}>{desk?.unmatchedPartRequests.length??0}</Text><Text style={s.small}>REQUESTED / ORDERED</Text></Card><Card><Text style={s.h1}>{desk?.partReturns.filter(r=>r.status!=='credited').length??0}</Text><Text style={s.small}>RETURNS / CREDITS</Text></Card></View>
    <Text style={s.h2}>Requested for jobs</Text>
    {!desk?.unmatchedPartRequests.length&&<Empty title="No requests waiting" detail="Technician requests will appear here."/>}
    {(desk?.unmatchedPartRequests??[]).map(item=><Card key={item.id}><Text style={s.eyebrow}>UNIT {item.unit} · {item.warehouseCode}</Text><Text style={s.h3}>{item.requestedText}</Text><Text style={s.body}>Quantity {item.requestedQuantity}</Text><Tag text={item.orderedAt?'ORDERED BY PHONE':'NEEDS ORDERING'}/>{item.orderedAt&&<><Text style={s.body}>{item.dealerName} · {item.orderedBy||'Parts Desk'}</Text><Text style={s.small}>{item.dealerPartNumber?`Part # ${item.dealerPartNumber}`:'Dealer part number pending'}{item.expectedArrival?` · Expected ${item.expectedArrival}`:''}</Text></>}<Button label={item.orderedAt?'Add part # / Edit order':'Ordered by phone'} disabled={disabled} onPress={()=>editPhone(item)}/></Card>)}
    <Text style={s.h2}>Wrong parts / returns</Text>
    {(desk?.partReturns??[]).filter(r=>r.status!=='credited').map(item=><Card key={item.id}><Text style={s.eyebrow}>UNIT {item.unit}</Text><Text style={s.h3}>{item.partNumber} × {item.quantity}</Text><Text style={s.body}>{item.description}</Text><Tag text={item.status==='pending'?'RETURN PENDING':'RETURNED · AWAITING CREDIT'} danger/><Text style={s.small}>{item.reason}{item.returnReference?` · ${item.returnReference}`:''}</Text><Button label={item.status==='pending'?'Mark returned':'Record credit'} kind="secondary" disabled={disabled} onPress={()=>{setReturning(item);setReference('');setError('')}}/></Card>)}
    {!(desk?.partReturns??[]).some(r=>r.status!=='credited')&&<Empty title="No returns waiting"/>}
    {phone&&<Sheet title="Ordered by phone" onClose={()=>setPhone(null)} busy={busy}><Text style={s.body}>Unit {phone.unit} · {phone.requestedText}</Text><Text style={s.small}>Only the dealer is required. Your name and the original order time are saved automatically.</Text>{error&&<Text accessibilityRole="alert" style={{color:c.red}}>{error}</Text>}<Field label="Dealer" value={dealer} onChange={setDealer} placeholder="Who did you call?"/><Field label="Part number — add later" value={partNumber} onChange={setPartNumber} placeholder="Dealer is looking it up"/><Field label="Order / quote reference (optional)" value={reference} onChange={setReference}/><Field label="Expected arrival (YYYY-MM-DD, optional)" value={arrival} onChange={setArrival}/><Button label={busy?'Saving…':phone.orderedAt?'Save order details':'Mark ordered by phone'} disabled={disabled||!dealer.trim()} onPress={()=>void savePhone()}/></Sheet>}
    {returning&&<Sheet title={returning.status==='pending'?'Record dealer return':'Record credit'} onClose={()=>setReturning(null)} busy={busy}><Text style={s.body}>{returning.partNumber} · Unit {returning.unit}</Text>{error&&<Text accessibilityRole="alert" style={{color:c.red}}>{error}</Text>}<Field label={returning.status==='pending'?'Return authorization / reference':'Credit memo / refund reference'} value={reference} onChange={setReference}/><Button label="Save reference" disabled={disabled||!reference.trim()} onPress={()=>void run('/parts-desk',{action:'updateReturn',returnId:returning.id,status:returning.status==='pending'?'returned':'credited',reference:reference.trim()},'Return record updated.').then(result=>{if(result)setReturning(null);else setError('Return was not confirmed. Check the message above.')})}/></Sheet>}
  </ScrollView>;
}
