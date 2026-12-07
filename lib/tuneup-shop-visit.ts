import {loadTuneupDue} from './tuneup-due-data';
import {createTuneupWorkOrderResult,findTuneupWorkCoverage,loadTuneupWorkCoverage} from './tuneup-create-work-order';

// Called only after a real shop work order is created or claimed, never while
// browsing the board. Fleet-wide scheduled generation remains opt-in/OFF.
export async function offerTuneupsAtShopVisit(db:D1Database,visitRepairId:number,userId:number) {
 if(!Number.isSafeInteger(visitRepairId)||visitRepairId<=0||!Number.isSafeInteger(userId)||userId<=0)
  throw new Error('A real shop visit and signed-in user are required.');
 const visit=await db.prepare(`SELECT id,equipment_id,technician_id,source,status FROM repairs
  WHERE id=? AND source IN ('manual','scheduled-pm','scheduled-annual','geotab-dvir','dvir-repair')
   AND lower(COALESCE(status,'')) NOT LIKE '%complete%'
   AND lower(COALESCE(status,'')) NOT LIKE '%cancel%'
   AND lower(COALESCE(status,'')) NOT LIKE 'deferred to next%'`)
  .bind(visitRepairId).first<{id:number;equipment_id:number;technician_id:number|null;source:string;status:string}>();
 if(!visit)return {eligible:0,linked:0,created:0,skipped:0,errors:[] as string[]};
 const rows=(await loadTuneupDue(db)).filter(row=>row.equipment_id===visit.equipment_id
  && !row.missing&&!row.reason&&['Due / overdue','Due soon'].includes(row.status));
 const coverage=await loadTuneupWorkCoverage(db);
 let linked=0,created=0,skipped=0;
 const errors:string[]=[];
 for(const row of rows.slice(0,30)){
  try{
   const existing=findTuneupWorkCoverage(row,coverage);
   if(existing&&!existing.reusable){skipped++;continue;}
   const result=existing?{repairId:existing.repairId,created:false}:await createTuneupWorkOrderResult(db,row,userId);
   const repairId=Number(result.repairId.replace(/^repair-/,''));
   if(!Number.isSafeInteger(repairId)||repairId<=0){skipped++;continue;}
   // The link and technician update are conditional on the live parent/child,
   // so a racing close, completion or component swap cannot re-open old work.
   const [link,assignment]=await db.batch([
    db.prepare(`INSERT INTO tuneup_shop_visit_links(repair_id,visit_repair_id)
      SELECT child.id,parent.id FROM repairs child JOIN repairs parent ON parent.id=?
      JOIN tuneup_repair_cycles c ON c.repair_id=child.id
      WHERE child.id=? AND child.source='tuneup'
       AND child.equipment_id=parent.equipment_id AND c.assignment_at=?
       AND parent.source IN ('manual','scheduled-pm','scheduled-annual','geotab-dvir','dvir-repair')
       AND lower(COALESCE(parent.status,'')) NOT LIKE '%complete%'
       AND lower(COALESCE(parent.status,'')) NOT LIKE '%cancel%'
       AND lower(COALESCE(child.status,'')) NOT LIKE '%complete%'
       AND lower(COALESCE(child.status,'')) NOT LIKE '%cancel%'
      ON CONFLICT(repair_id) DO UPDATE SET visit_repair_id=excluded.visit_repair_id,linked_at=CURRENT_TIMESTAMP
      WHERE tuneup_shop_visit_links.visit_repair_id IS NULL
        OR tuneup_shop_visit_links.visit_repair_id=excluded.visit_repair_id
        OR EXISTS(SELECT 1 FROM repairs old WHERE old.id=tuneup_shop_visit_links.visit_repair_id
          AND (lower(COALESCE(old.status,'')) LIKE '%complete%' OR lower(COALESCE(old.status,'')) LIKE '%cancel%'))`)
     .bind(visitRepairId,repairId,row.assigned_at),
    db.prepare(`UPDATE repairs SET technician_id=COALESCE(technician_id,
        (SELECT technician_id FROM repairs WHERE id=?)),
        status=CASE WHEN status LIKE 'Deferred to Next%'
           THEN CASE WHEN COALESCE(technician_id,(SELECT technician_id FROM repairs WHERE id=?)) IS NULL
             THEN 'New' ELSE 'Assigned' END
          WHEN status='New' AND COALESCE(technician_id,(SELECT technician_id FROM repairs WHERE id=?)) IS NOT NULL
             THEN 'Assigned' ELSE status END,
        updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND source='tuneup'
       AND EXISTS(SELECT 1 FROM tuneup_shop_visit_links WHERE repair_id=? AND visit_repair_id=?)
       AND lower(COALESCE(status,'')) NOT LIKE '%complete%'
       AND lower(COALESCE(status,'')) NOT LIKE '%cancel%'`)
     .bind(visitRepairId,visitRepairId,visitRepairId,repairId,repairId,visitRepairId)
   ]);
   if((link.meta.changes??0)>0){
    linked++;if(result.created)created++;
    await db.prepare(`INSERT INTO tuneup_shop_visit_events(repair_id,visit_repair_id,action,user_id)
     VALUES (?,?,'attached',?)`).bind(repairId,visitRepairId,userId).run();
   }else skipped++;
   void assignment;
  }catch(error){errors.push(row.item_name+': '+String(error));}
 }
 return {eligible:rows.length,linked,created,skipped,errors};
}
