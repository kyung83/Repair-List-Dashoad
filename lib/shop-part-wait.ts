type RequestContext={url:string;headers:Headers};

export async function autoWaitAfterRequest(
  db:D1Database,
  shopPOST:(request:Request)=>Promise<Response>,
  requestContext:RequestContext,
  user:{id:number;technicianId:number|null},
  repairId:number,
  detail:string,
) {
  const ownTimer = await db.prepare('SELECT repair_id FROM repair_labor_timers WHERE user_id = ?')
    .bind(user.id).first<{repair_id:number}>();

  if (Number(ownTimer?.repair_id ?? 0) === repairId) {
    const headers = new Headers(requestContext.headers);
    headers.set('content-type','application/json');
    headers.delete('content-length');
    const waitingRequest = new Request(requestContext.url,{
      method:'POST',
      headers,
      body:JSON.stringify({
        action:'repairOutcome',
        repairId:`repair-${repairId}`,
        outcome:'waiting_part',
        notes:detail,
      }),
    });
    const response = await shopPOST(waitingRequest);
    const payload = await response.json() as Record<string,unknown>;
    if (!response.ok || payload.ok === false) {
      throw new Error(String(payload.error ?? 'The part request was saved, but the repair could not move to Waiting on Part.'));
    }
    return payload;
  }

  const anyTimer = await db.prepare('SELECT user_id FROM repair_labor_timers WHERE repair_id = ? LIMIT 1')
    .bind(repairId).first<{user_id:number}>();
  if (anyTimer) return { waitingOnPart:false, activeLaborContinues:true };

  await db.batch([
    db.prepare(`
      UPDATE repairs
      SET status='Waiting on Part', updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND lower(COALESCE(status,'')) NOT LIKE '%complete%'
    `).bind(repairId),
    db.prepare(`
      INSERT INTO repair_job_events (repair_id,user_id,technician_id,action,detail)
      VALUES (?,?,?,'waiting_on_part',?)
    `).bind(repairId,user.id,user.technicianId,detail.slice(0,500)),
  ]);
  return { waitingOnPart:true, nextRepairId:null, laborStarted:false };
}

