import { env } from 'cloudflare:workers';
import { getSessionUser } from '@/lib/auth';
import { markGeotabDefectRepaired, syncGeotabDvir } from '@/lib/geotab';
import { getOpenCustomMaintenanceRepairs, syncCustomMaintenanceRepairs } from '@/lib/custom-maintenance-repairs';
import { GET as originalGET, POST as originalPOST } from './original';
import { assignToMeFromBoard } from './self-assign';
import { createRepairForTechnician, setUnitOosByTechnician } from './technician-actions';
import { REPAIR_BOARD_FUTURE_REPAIRS_SQL } from '@/lib/repair-board-future-repairs-sql';
import {offerTuneupsAtShopVisit} from '@/lib/tuneup-shop-visit';
import {
  confirmGeotabAlreadyResolved,
  listOpenGeotabRepairReviews,
  reopenRepairFromGeotabReview,
  retryGeotabRepairReview,
} from '@/lib/geotab-repair-review';

type BoardRepair = {
  id:string; source:string; issue:string; status:string; technicianId:number|null; activeTimer:unknown;
  outOfService:boolean; equipmentType:string; equipmentId:number|null; maintenanceId?:string;
};
type OosUnit = { openWork?: Array<{status?:string}>; [key:string]: unknown };
type FutureRepairRow = {
  id:number; equipment_id:number; repair_id:number; description:string;
  target_event_type:'pm'|'annual'; tagged_at:string; repair_status:string;
  unit:string; planned_part_count:number;
};
type AdminRepairRow = {
  id:number;
  equipment_id:number|null;
  unit:string;
  title:string;
  parts_text:string;
  priority:string;
  status:string;
  source:string;
  technician_id:number|null;
  opened_at:string;
};

function deferred(status: unknown) {
  return String(status ?? '').toLowerCase().startsWith('deferred to next');
}

function outsideRepair(status: unknown) {
  return String(status ?? '').toLowerCase().startsWith('outside - waiting on');
}

function maintenanceSource(source: unknown) {
  return ['pm','annual','pm-repair','annual-repair'].includes(String(source ?? ''));
}

function parsedDueNumber(text: string, pattern: RegExp) {
  const match = text.match(pattern);
  if (!match) return null;
  const value = Number(String(match[1]).replace(/,/g,''));
  return Number.isFinite(value) ? value : null;
}

function maintenanceUrgency(repair: BoardRepair) {
  if (!maintenanceSource(repair.source)) return 1_000_000;
  const text = `${repair.issue} ${repair.status}`.toLowerCase();
  const overdueScores: number[] = [];
  const dueScores: number[] = [];

  const milesOverdue = parsedDueNumber(text, /([\d,]+(?:\.\d+)?)\s*(?:miles?|mi)\s+overdue/);
  const daysOverdue = parsedDueNumber(text, /([\d,]+(?:\.\d+)?)\s*day\(s\)\s+overdue|([\d,]+(?:\.\d+)?)\s*days?\s+overdue/);
  const annualOverdue = parsedDueNumber(text, /overdue\s+by\s+([\d,]+(?:\.\d+)?)\s*day/);
  const milesDue = parsedDueNumber(text, /(?:due\s+)?in\s+([\d,]+(?:\.\d+)?)\s*(?:miles?|mi)/);
  const daysDue = parsedDueNumber(text, /(?:due\s+)?in\s+([\d,]+(?:\.\d+)?)\s*day/);

  if (milesOverdue != null) overdueScores.push(-(milesOverdue / 1000));
  if (daysOverdue != null) overdueScores.push(-(daysOverdue / 30));
  if (annualOverdue != null) overdueScores.push(-(annualOverdue / 30));
  if (overdueScores.length) return Math.min(...overdueScores);

  if (milesDue != null) dueScores.push(milesDue / 1000);
  if (daysDue != null) dueScores.push(daysDue / 30);
  if (dueScores.length) return Math.min(...dueScores);

  if (text.includes('overdue')) return -0.000001;
  if (text.includes('due soon') || text.includes('due')) return 1000;
  return 1_000_000;
}

function orderMaintenanceRows(repairs: BoardRepair[]) {
  const sorted = repairs
    .filter((repair) => maintenanceSource(repair.source))
    .sort((a,b) => maintenanceUrgency(a) - maintenanceUrgency(b)
      || String(a.equipmentId ?? '').localeCompare(String(b.equipmentId ?? ''), undefined, { numeric:true })
      || a.issue.localeCompare(b.issue));
  let index = 0;
  return repairs.map((repair) => maintenanceSource(repair.source) ? sorted[index++] : repair);
}

function numericRepairId(value: unknown) {
  const match = String(value ?? '').match(/^(?:repair-)?(\d+)$/);
  return match ? Number(match[1]) : 0;
}

async function managerUser(request: Request) {
  const user = await getSessionUser(env.DB, request);
  if (!user) throw new Error('Authentication required.');
  if (user.role !== 'manager' && user.role !== 'admin') {
    throw new Error('Manager or administrator access is required for this change.');
  }
  return user;
}

async function manualOpenRepair(value: unknown) {
  const id = numericRepairId(value);
  if (!id) throw new Error('Repair was not found.');
  const row = await env.DB.prepare(`
    SELECT r.id, r.equipment_id, COALESCE(e.unit,'') AS unit,
           r.title, COALESCE(r.parts_text,'') AS parts_text,
           COALESCE(r.priority,'2') AS priority, COALESCE(r.status,'New') AS status,
           COALESCE(r.source,'manual') AS source, r.technician_id, r.opened_at
    FROM repairs r
    LEFT JOIN equipment e ON e.id = r.equipment_id
    WHERE r.id = ?
  `).bind(id).first<AdminRepairRow>();
  if (!row) throw new Error('Repair was not found.');
  if (String(row.status).toLowerCase().includes('complete')) {
    throw new Error('Completed repairs must be corrected from Work Order Review so completed history stays auditable.');
  }
  if (row.source !== 'manual') {
    throw new Error('Only manually entered repairs can be changed or deleted here. DVIR, PM, Annual, and custom maintenance work stays tied to its source record.');
  }
  return row;
}

async function isDeferredRepair(value: unknown) {
  const id = numericRepairId(value);
  if (!id) return false;
  const row = await env.DB.prepare(`SELECT COALESCE(status,'') AS status FROM repairs WHERE id = ?`).bind(id).first<{status:string}>();
  return Boolean(row && deferred(row.status));
}

async function editManualRepair(request: Request, body: Record<string, unknown>) {
  const user = await managerUser(request);
  const repair = await manualOpenRepair(body.repairId ?? body.id);
  const title = String(body.title ?? '').trim().slice(0, 500);
  if (!title) throw new Error('Repair description cannot be blank.');
  const equipmentId = Number(body.equipmentId ?? repair.equipment_id ?? 0);
  if (!Number.isInteger(equipmentId) || equipmentId <= 0) throw new Error('Choose an active unit.');
  const equipment = await env.DB.prepare(`
    SELECT id, unit
    FROM equipment
    WHERE id = ? AND active = 1 AND merged_into_equipment_id IS NULL
  `).bind(equipmentId).first<{id:number;unit:string}>();
  if (!equipment) throw new Error('That unit is not an active Equipment record.');

  const unitChanged = Number(repair.equipment_id ?? 0) !== equipmentId;
  if (unitChanged) {
    const activeTimer = await env.DB.prepare('SELECT user_id FROM repair_labor_timers WHERE repair_id = ? LIMIT 1')
      .bind(repair.id).first<{user_id:number}>();
    if (activeTimer) throw new Error('Stop active labor before moving this repair to another unit.');

    const openPartCommitment = await env.DB.prepare(`
      SELECT 1 AS found
      WHERE EXISTS (
        SELECT 1 FROM repair_part_requests
        WHERE repair_id = ? AND status = 'open'
      ) OR EXISTS (
        SELECT 1 FROM unmatched_part_requests
        WHERE repair_id = ? AND status = 'open'
      )
      LIMIT 1
    `).bind(repair.id, repair.id).first<{found:number}>();
    if (openPartCommitment) {
      throw new Error('This repair has an open parts request. Resolve or cancel the parts request before moving the repair to another unit.');
    }

    const maintenanceLink = await env.DB.prepare(`
      SELECT id
      FROM pm_next_repairs
      WHERE status IN ('pending','attached')
        AND (repair_id = ? OR origin_repair_id = ? OR queued_from_repair_id = ? OR target_repair_id = ?)
      LIMIT 1
    `).bind(repair.id, repair.id, repair.id, repair.id).first<{id:number}>();
    if (maintenanceLink) {
      throw new Error('This repair is linked to a PM/Annual action. Remove that maintenance link before moving it to another unit.');
    }
  }

  const details:string[] = [];
  if (repair.title !== title) details.push(`description from “${repair.title}” to “${title}”`);
  if (unitChanged) details.push(`unit from ${repair.unit || 'unknown'} to ${equipment.unit}`);
  if (!details.length) return { ok:true, repairId:`repair-${repair.id}`, equipmentId, unit:equipment.unit, title };

  await env.DB.batch([
    env.DB.prepare(`
      UPDATE repairs
      SET title = ?, equipment_id = ?, location = CASE WHEN ? = 1 THEN '' ELSE location END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(title, equipmentId, unitChanged ? 1 : 0, repair.id),
    env.DB.prepare(`
      INSERT INTO repair_job_events (repair_id,user_id,technician_id,action,detail)
      VALUES (?,?,?,'repair_corrected',?)
    `).bind(repair.id, user.id, repair.technician_id, `${user.displayName} corrected ${details.join(' and ')}.`.slice(0,500)),
  ]);

  return { ok:true, repairId:`repair-${repair.id}`, equipmentId, unit:equipment.unit, title };
}

async function deleteManualRepair(request: Request, body: Record<string, unknown>) {
  const user = await managerUser(request);
  const repair = await manualOpenRepair(body.repairId ?? body.id);
  const reason = String(body.reason ?? '').trim().slice(0, 500);
  if (!reason) throw new Error('Enter a reason for deleting the mistaken repair.');

  const activity = await env.DB.prepare(`
    SELECT
      EXISTS(SELECT 1 FROM repair_labor_timers WHERE repair_id = ?) AS active_timer,
      EXISTS(SELECT 1 FROM repair_labor_entries WHERE repair_id = ?) AS labor,
      EXISTS(SELECT 1 FROM repair_parts WHERE repair_id = ?) AS used_parts,
      EXISTS(SELECT 1 FROM repair_planned_parts WHERE repair_id = ?) AS planned_parts,
      EXISTS(SELECT 1 FROM repair_part_requests WHERE repair_id = ?) AS part_requests,
      EXISTS(SELECT 1 FROM unmatched_part_requests WHERE repair_id = ?) AS unmatched_parts,
      EXISTS(SELECT 1 FROM attachments WHERE repair_id = ?) AS attachments,
      EXISTS(SELECT 1 FROM invoices WHERE repair_id = ?) AS invoices,
      EXISTS(SELECT 1 FROM maintenance_checklist_runs WHERE repair_id = ?) AS checklist,
      EXISTS(
        SELECT 1 FROM pm_next_repairs
        WHERE repair_id = ? OR origin_repair_id = ? OR queued_from_repair_id = ? OR target_repair_id = ?
      ) AS maintenance_links
  `).bind(
    repair.id, repair.id, repair.id, repair.id, repair.id, repair.id, repair.id, repair.id, repair.id,
    repair.id, repair.id, repair.id, repair.id,
  ).first<Record<string,number>>();
  const hasActivity = Object.values(activity ?? {}).some((value) => Number(value) > 0);
  if (hasActivity) {
    throw new Error('This repair already has recorded activity, so it cannot be deleted safely. Correct the unit or repair description instead so labor, parts, photos, and billing history are not lost.');
  }

  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO repair_admin_deletions (
        repair_id, equipment_id, unit, title, parts_text, priority, status, source,
        technician_id, opened_at, deleted_by_user_id, deleted_by_name, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      repair.id, repair.equipment_id, repair.unit, repair.title, repair.parts_text, repair.priority,
      repair.status, repair.source, repair.technician_id, repair.opened_at,
      user.id, user.displayName, reason,
    ),
    env.DB.prepare('DELETE FROM repairs WHERE id = ?').bind(repair.id),
  ]);

  return { ok:true, deleted:true, repairId:`repair-${repair.id}` };
}

async function markDvirRepairedFromBoard(request: Request, body: Record<string, unknown>) {
  const user = await getSessionUser(env.DB, request);
  if (!user) throw new Error('Authentication required.');
  if (user.role !== 'manager' && user.role !== 'admin') throw new Error('Manager or administrator access is required for this change.');

  const defectId = String(body.defectId ?? '').trim();
  if (!defectId) throw new Error('DVIR defect was not found.');
  const row = await env.DB.prepare(`
    SELECT geotab_log_id
    FROM dvir_defects
    WHERE geotab_defect_id = ?
  `).bind(defectId).first<{geotab_log_id:string}>();
  if (!row) throw new Error('DVIR defect was not found.');
  const logId = String(body.logId ?? row.geotab_log_id ?? '').trim();
  if (!logId) throw new Error('The Geotab DVIR log could not be found.');

  const local = await env.DB.prepare(`
    UPDATE dvir_defects
    SET repaired = 1,
        local_repaired = 1,
        repair_date = COALESCE(repair_date, CURRENT_TIMESTAMP),
        updated_at = CURRENT_TIMESTAMP
    WHERE geotab_defect_id = ?
  `).bind(defectId).run();
  if (Number(local.meta.changes ?? 0) === 0) throw new Error('DVIR defect could not be marked repaired.');

  let geotabSynced = false;
  let warning = '';
  try {
    await markGeotabDefectRepaired(env, logId, defectId);
    await env.DB.prepare(`
      UPDATE dvir_defects
      SET local_repaired = 0, updated_at = CURRENT_TIMESTAMP
      WHERE geotab_defect_id = ?
    `).bind(defectId).run();
    geotabSynced = true;
  } catch (error) {
    warning = 'Marked repaired on the Repair Board. Geotab writeback is pending because Geotab could not accept the update.';
    console.warn(JSON.stringify({
      event:'repair_board_dvir_geotab_writeback_pending',
      defectId,
      logId,
      userId:user.id,
      error:String(error),
    }));
  }

  return Response.json({
    ok:true,
    defectId,
    logId,
    localRepaired:true,
    geotabSynced,
    warning:warning || undefined,
  }, { headers:{ 'cache-control':'no-store' } });
}

export async function GET(request: Request) {
  const sessionUser = await getSessionUser(env.DB, request);
  if (sessionUser) await syncCustomMaintenanceRepairs(env.DB);

  const response = await originalGET(request);
  if (!response.ok) return response;
  const payload = await response.json() as {
    repairs?: BoardRepair[];
    oosUnits?: OosUnit[];
    summary?: Record<string, number>;
    [key:string]: unknown;
  };
  const customRepairs = sessionUser ? await getOpenCustomMaintenanceRepairs(env.DB) : new Map<number,{maintenanceSourceId:string;issue:string;dueSort:number}>();
  const repairs = orderMaintenanceRows((payload.repairs ?? [])
    .map((repair) => {
      const repairId = numericRepairId(repair.id);
      const custom = repairId ? customRepairs.get(repairId) : undefined;
      return custom
        ? { ...repair, source:'pm-repair', maintenanceId:custom.maintenanceSourceId, issue:custom.issue }
        : repair;
    })
    .filter((repair) => !deferred(repair.status) && !outsideRepair(repair.status)));
  payload.repairs = repairs;
  // These are queued future-service notes, not active Repair Board work.
  // Keep active counts, job assignment, and PM scheduling unchanged.
  // Their source-of-truth is the same pending pm_next_repairs queue used by
  // Planned Repairs / Unit Hub; attached work moves to the normal active rows.
  const pendingFutureRepairs = await env.DB.prepare(REPAIR_BOARD_FUTURE_REPAIRS_SQL).all<FutureRepairRow>();
  payload.futureRepairs = pendingFutureRepairs.results.map((row)=>({
    id:row.id,
    equipmentId:row.equipment_id,
    repairId:`repair-${row.repair_id}`,
    unit:row.unit,
    description:row.description,
    targetEventType:row.target_event_type,
    repairStatus:row.repair_status,
    taggedAt:row.tagged_at,
    plannedPartCount:Number(row.planned_part_count||0),
  }));
  if (Array.isArray(payload.oosUnits)) {
    payload.oosUnits = payload.oosUnits.map((unit) => ({
      ...unit,
      openWork: Array.isArray(unit.openWork)
        ? unit.openWork.filter((work) => !deferred(work.status) && !outsideRepair(work.status))
        : unit.openWork,
    }));
  }
  const geotabReview = sessionUser && (sessionUser.role === 'manager' || sessionUser.role === 'admin')
    ? await listOpenGeotabRepairReviews(env.DB)
    : [];
  payload.geotabReview = geotabReview;
  payload.summary = {
    ...(payload.summary ?? {}),
    geotabReview: geotabReview.length,
    total: repairs.length,
    trucks: repairs.filter((row) => !row.outOfService && /truck|tractor|vehicle/i.test(row.equipmentType)).length,
    trailers: repairs.filter((row) => !row.outOfService && /trailer/i.test(row.equipmentType)).length,
    dvirOpen: repairs.filter((row) => row.source === 'dvir' || row.source === 'dvir-repair').length,
    maintenanceDue: repairs.filter((row) => maintenanceSource(row.source)).length,
    unassigned: repairs.filter((row) => row.technicianId === null).length,
    activeLabor: repairs.filter((row) => row.activeTimer !== null).length,
  };
  return Response.json(payload, { status: response.status, headers: { 'cache-control':'no-store' } });
}

// Only actual shop work-order actions activate due tune-ups; reading the board is side-effect free.
async function attachVisitTuneups(request:Request,repairId:unknown) {
 const id=Number(String(repairId??'').replace(/^repair-/,''));
 if(!Number.isSafeInteger(id)||id<=0)return;
 try{
  const user=await getSessionUser(env.DB,request.clone());
  if(!user)return;
  const result=await offerTuneupsAtShopVisit(env.DB,id,user.id);
  if(result.errors.length)console.error(JSON.stringify({event:'tuneup_visit_attach_partial',visitId:id,errors:result.errors}));
 }catch(error){
  console.error(JSON.stringify({event:'tuneup_visit_attach_failed',visitId:id,error:String(error)}));
 }
}
export async function POST(request: Request) {
  const clone = request.clone();
  let body: Record<string, unknown> | null = null;
  try {
    body = await clone.json() as Record<string, unknown>;
  } catch {
    // The original handler owns validation for malformed/non-JSON requests.
  }

  // Due PMs, annuals, and unmaterialized DVIRs are board rows, not yet repairs.
  // Reuse the existing materialization action before setting the persistent Pull Thru
  // flag. This keeps the normal checklist, Geotab, assignment and tablet alert flows.
  if (body && String(body.action ?? '') === 'setPullThru') {
    const sourceId = String(body.repairId ?? '');
    const due = /^(pm|annual)-(\d+)$/.exec(sourceId);
    const rawDvir = sourceId.startsWith('dvir-') && !sourceId.startsWith('repair-');
    if (due || rawDvir) {
      try {
        await managerUser(request.clone());
        if (body.pullThru !== true) throw new Error('A due item must first be made into a work order before its Pull Thru flag can be cleared.');
        const headers = new Headers(request.headers);
        headers.set('content-type', 'application/json');
        headers.delete('content-length');
        const forward = (payload:Record<string,unknown>) => originalPOST(new Request(request.url,{
          method:'POST',headers,body:JSON.stringify(payload),
        }));
        const created = await forward(due
          ? {action:'createMaintenanceRepair',maintenanceId:sourceId}
          : {action:'createDvirRepair',defectId:String(body.defectId ?? sourceId.slice(5))});
        const creation = await created.json() as {ok?:boolean;error?:string;repairId?:string};
        if (!created.ok || !creation.ok || !creation.repairId) {
          throw new Error(creation.error || 'Could not create the work order for Pull Thru.');
        }
        const marked = await forward({action:'setPullThru',repairId:creation.repairId,pullThru:true});
        const result = await marked.json() as {ok?:boolean;error?:string};
        if (!marked.ok || !result.ok) {
          throw new Error(result.error || 'Work order was created, but Pull Thru could not be saved. Check the new work order before retrying.');
        }
        await attachVisitTuneups(request.clone(),creation.repairId);
        return Response.json({ok:true,repairId:creation.repairId,pullThru:true,createdWorkOrder:!creation.existing});
      } catch (error) {
        return Response.json({ok:false,error:error instanceof Error?error.message:'Pull Thru could not be saved.'},{status:400});
      }
    }
  }

  if (body && String(body.action ?? '') === 'syncDvir') {
    try {
      await managerUser(request);
      const dvir = await syncGeotabDvir(env);
      return Response.json({ ok:true, dvir }, { headers:{ 'cache-control':'no-store' } });
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_dvir_manual_sync_failed', error:String(error) }));
      return Response.json({ ok:false, error:error instanceof Error ? error.message : 'DVIR synchronization failed.' }, { status:500 });
    }
  }

  if (body && String(body.action ?? '') === 'assignToMe') {
    try {
      const result = await assignToMeFromBoard(request, body);
      await attachVisitTuneups(request.clone(),result.repairId);
      return Response.json(result, { headers:{ 'cache-control':'no-store' } });
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_self_assign_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Work could not be assigned.' }, { status:400 });
    }
  }

  if (body && String(body.action ?? '') === 'createRepairForMe') {
    try {
      const result = await createRepairForTechnician(request, body);
      await attachVisitTuneups(request.clone(),result.repairId);
      return Response.json(result, { headers:{ 'cache-control':'no-store' } });
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_technician_create_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Repair could not be added.' }, { status:400 });
    }
  }

  if (body && String(body.action ?? '') === 'setUnitOos') {
    const user = await getSessionUser(env.DB,request);
    if (user?.role === 'mechanic') {
      try {
        const result = await setUnitOosByTechnician(request, body);
        return Response.json(result, { headers:{ 'cache-control':'no-store' } });
      } catch (error) {
        console.error(JSON.stringify({ event:'repair_board_technician_oos_failed', error:String(error) }));
        return Response.json({ error:error instanceof Error ? error.message : 'Unit could not be placed out of service.' }, { status:400 });
      }
    }
  }

  if (body && String(body.action ?? '') === 'editRepair') {
    try {
      const result = await editManualRepair(request, body);
      return Response.json(result, { headers:{ 'cache-control':'no-store' } });
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_admin_edit_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Repair could not be corrected.' }, { status:400 });
    }
  }

  if (body && String(body.action ?? '') === 'deleteRepair') {
    try {
      const result = await deleteManualRepair(request, body);
      return Response.json(result, { headers:{ 'cache-control':'no-store' } });
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_admin_delete_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Repair could not be deleted.' }, { status:400 });
    }
  }

  if (body && await isDeferredRepair(body.repairId ?? body.id)) {
    return Response.json({ error: 'This repair is intentionally saved for its next PM/Annual.' }, { status:400 });
  }

  if (body && String(body.action ?? '') === 'retryGeotabRepair') {
    try {
      const user=await managerUser(request);
      const result=await retryGeotabRepairReview(env,{
        reviewId:Number(body.reviewId??0),
        userId:user.id,
        userName:user.displayName,
      });
      return Response.json(result,{headers:{'cache-control':'no-store'}});
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_geotab_retry_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Geotab retry failed.' }, { status:400 });
    }
  }

  if (body && String(body.action ?? '') === 'confirmGeotabResolved') {
    try {
      const user=await managerUser(request);
      const result=await confirmGeotabAlreadyResolved(env.DB,{
        reviewId:Number(body.reviewId??0),
        userId:user.id,
        userName:user.displayName,
        note:body.note,
      });
      return Response.json(result,{headers:{'cache-control':'no-store'}});
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_geotab_confirm_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Geotab review could not be resolved.' }, { status:400 });
    }
  }

  if (body && String(body.action ?? '') === 'reopenGeotabRepair') {
    try {
      const user=await managerUser(request);
      const result=await reopenRepairFromGeotabReview(env.DB,{
        reviewId:Number(body.reviewId??0),
        userId:user.id,
        userName:user.displayName,
        note:body.note,
      });
      return Response.json(result,{headers:{'cache-control':'no-store'}});
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_geotab_reopen_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'Repair could not be reopened.' }, { status:400 });
    }
  }

  if (body && String(body.action ?? '') === 'markDvirRepaired') {
    try {
      return await markDvirRepairedFromBoard(request, body);
    } catch (error) {
      console.error(JSON.stringify({ event:'repair_board_mark_dvir_repaired_failed', error:String(error) }));
      return Response.json({ error:error instanceof Error ? error.message : 'DVIR defect could not be marked repaired.' }, { status:400 });
    }
  }

  const visitSessionRequest=request.clone();
  const response=await originalPOST(request);
  if(response.ok&&body&&['createRepair','createMaintenanceRepair','createDvirRepair'].includes(String(body.action??''))){
   try{
    const payload=await response.clone().json() as {ok?:boolean;repairId?:string};
    if(payload.ok&&payload.repairId)await attachVisitTuneups(visitSessionRequest,payload.repairId);
   }catch(error){console.error(JSON.stringify({event:'tuneup_visit_response_parse_failed',error:String(error)}));}
  }
  return response;
}
