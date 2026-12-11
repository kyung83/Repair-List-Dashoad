/**
 * Optional narrower comparison than repair category:
 * two mechanics must have completed jobs with the same saved repair type/
 * checklist and the same normalized repair title. Do not guess at synonyms.
 * Only already eligible single-tech, timer-confirmed completed jobs count.
 */
const text = value => String(value ?? '').trim();
const roundHours = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const roundPercent = value => Math.round((Number(value) + Number.EPSILON) * 10) / 10;

export function sameJobDescriptionComparisons(workOrders) {
  const groups = new Map();
  for (const job of workOrders || []) {
    if (!job.comparable) continue;
    const normalized = text(job.title).toLowerCase().replace(/[^a-z0-9]+/g,' ').replace(/\s+/g,' ').trim();
    if (normalized.length < 4 || normalized === 'repair' || normalized === 'maintenance') continue;
    const key = job.category.key + '|title:' + normalized;
    const group = groups.get(key) || {
      key, jobType: text(job.title), scope: text(job.category.name), techs: new Map(),
    };
    const techId = Number(job.technicianId);
    const own = group.techs.get(techId) || {
      technicianId:techId, technician:job.technician, totalHours:0, jobCount:0, workOrderIds:[],
    };
    own.totalHours += Number(job.hours) || 0;
    own.jobCount += 1;
    own.workOrderIds.push(job.repairId);
    group.techs.set(techId, own);
    groups.set(key, group);
  }
  const comparisons = [];
  for (const group of groups.values()) {
    if (group.techs.size < 2) continue;
    const totals = [...group.techs.values()];
    const sumHours = totals.reduce((sum,person)=>sum+person.totalHours,0);
    const sumJobs = totals.reduce((sum,person)=>sum+person.jobCount,0);
    for (const person of totals) {
      const peerJobs=sumJobs-person.jobCount;
      const peerAvg=peerJobs ? (sumHours-person.totalHours)/peerJobs : null;
      const average=person.totalHours/person.jobCount;
      comparisons.push({
        categoryKey:group.key, jobType:group.jobType, scope:group.scope,
        technicianId:person.technicianId, technician:person.technician,
        jobCount:person.jobCount, totalHours:roundHours(person.totalHours),
        averageHours:roundHours(average), peerJobs, peerTechnicians:totals.length-1,
        peerAverageHours:peerAvg===null?null:roundHours(peerAvg),
        timeVsPeersPercent:peerAvg!==null&&peerAvg>0?roundPercent((average/peerAvg-1)*100):null,
        sample:person.jobCount>=3&&peerJobs>=3&&totals.length>=3?'More observations':'Small comparison sample',
        workOrderIds:person.workOrderIds,
      });
    }
  }
  return comparisons.sort((a,b)=>a.jobType.localeCompare(b.jobType)||a.technician.localeCompare(b.technician));
}

/** With both techs selected, compare only their own jobs, not all colleagues. */
export function selectedPairComparisons(comparisons, first, second) {
  if (!first || !second || String(first)===String(second)) return comparisons;
  const byKey=new Map();
  for (const item of comparisons) {
    if (String(item.technicianId)!==String(first)&&String(item.technicianId)!==String(second))continue;
    const members=byKey.get(item.categoryKey)||[];
    members.push(item);
    byKey.set(item.categoryKey,members);
  }
  const result=[];
  for (const members of byKey.values()) {
    if (members.length!==2 || new Set(members.map(row=>row.technicianId)).size!==2)continue;
    for (const person of members) {
      const other=members.find(row=>row.technicianId!==person.technicianId);
      const avg=Number(other.averageHours);
      result.push({
        ...person,
        peerJobs:other.jobCount,
        peerTechnicians:1,
        peerAverageHours:other.averageHours,
        timeVsPeersPercent:avg>0?roundPercent((person.averageHours/avg-1)*100):null,
        sample:person.jobCount>=3&&other.jobCount>=3?'More observations':'Small comparison sample',
      });
    }
  }
  return result;
}
