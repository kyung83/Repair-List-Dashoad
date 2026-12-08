import type {Job,User} from './types';
export const isManager=(user:User|null)=>user?.role==='manager'||user?.role==='admin';
export const isComplete=(status:string)=>/(^|[\s_-])completed?($|[\s_-])/i.test(status);
export const isWaiting=(status:string)=>/waiting (?:on|for) part/i.test(status);
export function visibleJobs(jobs:Job[],user:User,scope:'mine'|'all',query=''){
  const term=query.trim().toLowerCase();
  return jobs.filter(job=>/^repair-\d+$/.test(job.id)&&!isComplete(job.status)&&(scope==='all'&&isManager(user)||job.technicianId===user.technicianId&&user.technicianId!==null||user.technicianId!==null&&job.teamIds?.includes(user.technicianId)))
    .filter(job=>!term||`${job.unit} ${job.issue} ${job.assignedTo} ${job.location??''}`.toLowerCase().includes(term));
}
export function elapsed(startedAt:string,now=Date.now()){
  const normalized=/Z$|[+-]\d\d:\d\d$/.test(startedAt)?startedAt:startedAt.replace(' ','T')+'Z';
  const minutes=Math.max(0,Math.floor((now-Date.parse(normalized))/60000));
  if(!Number.isFinite(minutes))return '0:00';
  return `${Math.floor(minutes/60)}:${String(minutes%60).padStart(2,'0')}`;
}
export function positiveQuantity(value:string){const n=Number(value);if(!Number.isFinite(n)||n<=0)throw new Error('Enter a quantity greater than zero.');return n;}
export function serverOrigin(value:string){const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw new Error('Use a secure server origin without a path.');return url.origin;}
