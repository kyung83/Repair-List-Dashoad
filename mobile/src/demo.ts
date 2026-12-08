import type {User,Shop,Job,Review,Desk,Board,Result} from './types';

export function createPractice(role:'mechanic'|'manager'){
  const user:User={id:role==='mechanic'?22:1,username:'practice',displayName:role==='mechanic'?'Practice Technician':'Practice Manager',role,technicianId:22};
  const jobs:Job[]=[
    {id:'repair-1',unit:'482',issue:'Coolant leak at the water pump',status:'In Progress',assignedTo:'Practice Technician',technicianId:22,location:'Clare',source:'manual',equipmentType:'Truck',priority:'2'},
    {id:'repair-2',unit:'T-318',issue:'Replace damaged clearance light',status:'Waiting on Part',assignedTo:'Practice Technician',technicianId:22,location:'Clare',source:'manual',equipmentType:'Trailer',priority:'2'},
    {id:'repair-3',unit:'507',issue:'Air leak at the rear brake chamber',status:'Assigned',assignedTo:'Practice Technician',technicianId:22,location:'Clare',source:'manual',equipmentType:'Truck',outOfService:true,priority:'1'},
    {id:'repair-4',unit:'T-640',issue:'Inspect landing gear handle',status:'New',assignedTo:'Unassigned',technicianId:null,location:'Clare',source:'manual',equipmentType:'Trailer',priority:'3'},
  ];
  const shop:Shop={user,repairs:jobs,activeTimer:{repairId:'repair-1',startedAt:new Date(Date.now()-22*60000).toISOString(),unit:'482',title:jobs[0].issue},
    parts:[{id:1,partNumber:'WP-482',description:'Water pump',quantityOnHand:1,available:1,inventoryClass:'one_time',warehouseStocks:[{warehouseCode:'CLARE',warehouseName:'Clare',available:1}]},
      {id:2,partNumber:'LED-CLR',description:'LED clearance light',quantityOnHand:6,available:6,inventoryClass:'stock',warehouseStocks:[{warehouseCode:'CLARE',warehouseName:'Clare',available:6}]}],
    partRequests:[{id:1,repairId:'repair-2',partId:2,partNumber:'LED-CLR',description:'LED clearance light',reservedQuantity:1,shortageQuantity:0,remainingQuantity:1,status:'open'}]};
  const reviews:Record<string,Review>=Object.fromEntries(jobs.map(job=>[job.id,{ok:true,canCorrect:true,parts:job.id==='repair-1'?[{partId:1,partNumber:'WP-482',description:'Water pump',quantity:1}]:[],notes:[],requests:shop.partRequests.filter(r=>r.repairId===job.id),unmatchedRequests:[]} ]));
  const desk:Desk={unmatchedPartRequests:[{id:10,unit:'507',requestedText:'Rear brake chamber — dealer lookup',requestedQuantity:1,warehouseCode:'CLARE'}],partReturns:[],summary:{waitingJobs:1,readyJobs:1,unmatchedParts:1},requests:shop.partRequests};
  let next=100;
  const photos:Record<string,{id:number;url:string;note:string}[]>={};
  const find=(id:unknown)=>{const job=jobs.find(j=>j.id===id);if(!job)throw Error('Choose a job first.');return job};
  const wait=(job:Job)=>{job.status='Waiting on Part';if(shop.activeTimer?.repairId===job.id)shop.activeTimer=null};
  async function request<T=Result>(path:string,options:{method?:string;body?:unknown}={}):Promise<T>{
    const url=new URL(path,'https://practice.invalid'),body=(options.body??{}) as Record<string,unknown>,method=options.method??'GET';
    let output:unknown;
    if(method==='GET'){
      switch(url.pathname){
        case '/shop':output=shop;break;
        case '/board':output={repairs:jobs,technicians:[{id:22,name:'Practice Technician'},{id:23,name:'Second Technician'}]} satisfies Board;break;
        case '/review':output=reviews[String(url.searchParams.get('repairId'))]??{parts:[],notes:[],requests:[],unmatchedRequests:[]};break;
        case '/parts-desk':output=desk;break;
        case '/photos':output={ok:true,photos:photos[String(url.searchParams.get('repairId'))]??[]};break;
        default:throw Error('This practice screen is not available.');
      }
    }else{
      output={ok:true};
      if(url.pathname==='/shop'){
        const job=find(body.repairId??shop.activeTimer?.repairId);
        if(body.action==='startUnit'||body.action==='switchRepair'){
          if(shop.activeTimer){const prior=find(shop.activeTimer.repairId);if(prior.status==='In Progress')prior.status='Assigned'}
          job.status='In Progress';shop.activeTimer={repairId:job.id,unit:job.unit,title:job.issue,startedAt:new Date().toISOString()};
        }else if(body.action==='repairOutcome'){
          job.status=body.outcome==='repaired'?'Completed':body.outcome==='waiting_part'?'Waiting on Part':'Assigned';shop.activeTimer=null;
        }else if(body.action==='doneUnit'){job.status='Assigned';shop.activeTimer=null}
        else if(body.action==='usePart'){
          const part=shop.parts.find(p=>p.id===body.partId),quantity=Number(body.quantity);
          if(!part||!Number.isFinite(quantity)||quantity<=0||quantity>Number(part.available))throw Error('That quantity is not available.');
          part.available=Number(part.available)-quantity;part.quantityOnHand=part.available;
          const used=reviews[job.id].parts.find(p=>p.partId===part.id);if(used)used.quantity+=quantity;else reviews[job.id].parts.push({partId:part.id,partNumber:part.partNumber,description:part.description,quantity});
        }else if(body.action==='useReservedPart'){
          const line=shop.partRequests.find(r=>r.id===body.requestId);if(!line||line.reservedQuantity<=0)throw Error('No ready quantity remains.');
          reviews[line.repairId].parts.push({partId:line.partId,partNumber:line.partNumber,description:line.description,quantity:line.reservedQuantity});
          line.reservedQuantity=0;line.remainingQuantity=0;line.status='closed';
        }
      }else if(url.pathname==='/notes'){
        const job=find(body.repairId);reviews[job.id].notes.unshift({id:next++,detail:String(body.note),technician:user.displayName,createdAt:new Date().toISOString()});
      }else if(url.pathname==='/parts/request'){
        const job=find(body.repairId),id=next++;const line={id,requestedText:String(body.requestedText),requestedQuantity:Number(body.quantity),status:'open'};
        reviews[job.id].unmatchedRequests.push(line);desk.unmatchedPartRequests.push({...line,unit:job.unit,warehouseCode:'CLARE'});wait(job);output={ok:true,waitingOnPart:true};
      }else if(url.pathname==='/parts/wrong'){
        const job=find(body.repairId),review=reviews[job.id];
        const part=body.requestId?shop.partRequests.find(p=>p.id===body.requestId):review.parts.find(p=>p.partId===body.partId);
        if(!part)throw Error('This part has already been reported.');
        const quantity='quantity' in part?part.quantity:part.reservedQuantity;
        desk.partReturns.push({id:next++,partNumber:part.partNumber,description:part.description,unit:job.unit,quantity,status:'pending',reason:'Wrong part / does not fit',returnReference:''});
        if('quantity' in part)review.parts=review.parts.filter(p=>p!==part);else{part.reservedQuantity=0;part.remainingQuantity=0;part.status='closed'}
        const replacement={id:next++,requestedText:`Replacement needed: ${part.description}`,requestedQuantity:quantity,status:'open'};
        review.unmatchedRequests.push(replacement);desk.unmatchedPartRequests.push({...replacement,unit:job.unit,warehouseCode:'CLARE'});wait(job);output={ok:true,waitingOnPart:true};
      }else if(url.pathname==='/parts-desk'){
        if(role!=='manager')throw Error('Manager access required.');
        if(body.action==='phoneOrder'){
          if(!String(body.dealerName??'').trim())throw Error('Enter the dealer.');
          const line=desk.unmatchedPartRequests.find(r=>r.id===body.requestId);if(!line)throw Error('Request was not found.');
          Object.assign(line,{dealerName:String(body.dealerName),dealerPartNumber:String(body.partNumber??''),orderReference:String(body.reference??''),expectedArrival:String(body.expectedArrival??''),orderedAt:line.orderedAt??new Date().toISOString(),orderedBy:line.orderedBy??user.displayName});
        }else if(body.action==='updateReturn'){
          const line=desk.partReturns.find(r=>r.id===body.returnId);if(line){line.status=String(body.status);line.returnReference=String(body.reference)}
        }
      }else if(url.pathname==='/board'){
        if(role!=='manager')throw Error('Manager access required.');const job=find(body.repairId);
        if(body.action==='assignTechnician'){job.technicianId=Number(body.technicianId)||null;job.assignedTo=job.technicianId===22?'Practice Technician':job.technicianId===23?'Second Technician':'Unassigned';job.status='Assigned'}
        if(body.action==='setPriority')job.priority=String(body.priority);
      }else throw Error('This practice action is not available.');
    }
    return JSON.parse(JSON.stringify(output)) as T;
  }
  function addPhoto(repairId:string,uri:string,note:string){(photos[repairId]??=[]).push({id:next++,url:uri,note})}
  return {user,request,addPhoto};
}
