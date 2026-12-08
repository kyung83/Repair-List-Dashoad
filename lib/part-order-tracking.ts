const clean=(value:unknown,max=180)=>String(value??'').trim().slice(0,max);

export async function savePhoneOrder(db:D1Database,input:Record<string,unknown>,userId:number){
  const requestId=Number(input.requestId);
  const dealer=clean(input.dealerName);
  const partNumber=clean(input.partNumber,120);
  const reference=clean(input.reference,120);
  const expectedArrival=clean(input.expectedArrival,10);
  if(!Number.isInteger(requestId)||requestId<=0)throw new Error('Choose a technician part request.');
  if(!dealer)throw new Error('Enter the dealer you called.');
  if(expectedArrival&&!/^\d{4}-\d{2}-\d{2}$/.test(expectedArrival))throw new Error('Choose an expected arrival date.');
  const result=await db.prepare(`
    UPDATE unmatched_part_requests SET order_method='phone',dealer_name=?,dealer_part_number=?,
      order_reference=?,expected_arrival=?,ordered_by_user_id=COALESCE(ordered_by_user_id,?),
      ordered_at=COALESCE(ordered_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND status='open' AND matched_part_id IS NULL
      AND EXISTS(SELECT 1 FROM repairs r WHERE r.id=repair_id AND lower(COALESCE(r.status,'')) NOT LIKE '%complete%')
  `).bind(dealer,partNumber,reference,expectedArrival,userId,requestId).run();
  if(!result.meta.changes)throw new Error('This request is closed, already received, or belongs to a completed repair.');
  return {ok:true,requestId};
}

export async function listPartReturns(db:D1Database){
  return (await db.prepare(`
    SELECT q.id,q.repair_id AS repairId,p.part_number AS partNumber,p.description,
      q.quantity,q.reason,q.status,q.return_reference AS returnReference,q.reported_at AS reportedAt,
      COALESCE(e.unit,'') AS unit,w.code AS warehouseCode,w.name AS warehouseName,
      COALESCE(u.display_name,u.username,'') AS reportedBy
    FROM part_return_requests q JOIN parts p ON p.id=q.part_id JOIN warehouses w ON w.id=q.warehouse_id
    JOIN repairs r ON r.id=q.repair_id LEFT JOIN equipment e ON e.id=r.equipment_id
    LEFT JOIN app_users u ON u.id=q.reported_by_user_id
    WHERE q.status<>'credited' ORDER BY q.reported_at,q.id
  `).all()).results;
}

export async function updatePartReturn(db:D1Database,input:Record<string,unknown>){
  const id=Number(input.returnId),status=clean(input.status),reference=clean(input.reference,180);
  if(!Number.isInteger(id)||id<=0||!['returned','credited'].includes(status))throw new Error('Choose a valid return action.');
  if(!reference)throw new Error('Enter the return or credit reference.');
  const result=await db.prepare(`UPDATE part_return_requests SET status=?,return_reference=?,updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND (status='pending' OR (status='returned' AND ?='credited'))`)
    .bind(status,reference,id,status).run();
  if(!result.meta.changes)throw new Error('Return is already updated or was not found.');
  return {ok:true};
}

export async function listPartOrderHistory(db:D1Database){
  return (await db.prepare(`SELECT ev.id,p.part_number AS partNumber,p.description,w.code AS warehouseCode,
    ev.quantity,ev.created_at AS orderedAt,COALESCE(u.display_name,u.username,'') AS orderedBy
    FROM part_lifecycle_events ev JOIN parts p ON p.id=ev.part_id JOIN warehouses w ON w.id=ev.warehouse_id
    LEFT JOIN app_users u ON u.id=ev.user_id WHERE ev.event_type='ordered' ORDER BY ev.id DESC LIMIT 100`).all()).results;
}

export async function reportReservedWrongPart(db:D1Database,input:{requestId:number;repairId:number;partId:number;userId:number;technicianId:number|null;operationKey:string;reason:string}){
  const request=await db.prepare(`SELECT q.id,q.warehouse_id,q.requested_quantity-q.used_quantity AS remaining,
    d.reserved_quantity,p.part_number,p.description,w.code AS warehouse_code
    FROM repair_part_requests q JOIN derived_repair_part_reservations d ON d.request_id=q.id
    JOIN parts p ON p.id=q.part_id JOIN warehouses w ON w.id=q.warehouse_id
    WHERE q.id=? AND q.repair_id=? AND q.part_id=? AND q.status='open'`)
    .bind(input.requestId,input.repairId,input.partId).first<{id:number;warehouse_id:number;remaining:number;reserved_quantity:number;part_number:string;description:string;warehouse_code:string}>();
  const quantity=Number(request?.reserved_quantity??0);
  if(!request||quantity<=0)throw new Error('No ready quantity remains on this request. Refresh the job.');
  const stock=await db.prepare(`SELECT id,quantity_on_hand FROM part_warehouse_stock WHERE part_id=? AND warehouse_id=? AND quantity_on_hand>0 ORDER BY id`)
    .bind(input.partId,request.warehouse_id).all<{id:number;quantity_on_hand:number}>();
  const statements:D1PreparedStatement[]=[];
  let remaining=quantity;
  for(const row of stock.results){
    const take=Math.min(remaining,Number(row.quantity_on_hand));if(take<=0)continue;
    statements.push(db.prepare(`UPDATE part_warehouse_stock SET quantity_on_hand=quantity_on_hand-?,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND quantity_on_hand>=? AND EXISTS(SELECT 1 FROM repair_part_requests WHERE id=? AND status='open')`)
      .bind(take,row.id,take,request.id));
    statements.push(db.prepare(`INSERT INTO part_return_requests(repair_id,part_id,warehouse_id,quantity,reported_by_user_id,reason,operation_key)
      VALUES(?,?,?,CASE WHEN changes()=1 THEN ? ELSE NULL END,?,?,?)`)
      .bind(input.repairId,input.partId,request.warehouse_id,take,input.userId,input.reason,`${input.operationKey}:${row.id}`));
    remaining-=take;
  }
  if(remaining>0.000001)throw new Error('Stock changed. Refresh the job before reporting this part.');
  statements.push(
    db.prepare(`UPDATE repair_part_requests SET requested_quantity=used_quantity,reserved_quantity=0,status='closed',closed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(request.id),
    db.prepare(`INSERT INTO unmatched_part_requests(repair_id,requested_text,requested_quantity,warehouse_code,requested_by_user_id,technician_id)
      VALUES(?,?,?,?,?,?)`).bind(input.repairId,`Replacement needed: ${request.description}`.slice(0,180),request.remaining,request.warehouse_code,input.userId,input.technicianId),
    db.prepare(`UPDATE parts SET quantity_on_hand=COALESCE((SELECT SUM(quantity_on_hand) FROM part_warehouse_stock WHERE part_id=?),0),updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(input.partId,input.partId),
    db.prepare(`INSERT INTO repair_job_events(repair_id,user_id,technician_id,action,detail) VALUES(?,?,?,'wrong_part_reported',?)`)
      .bind(input.repairId,input.userId,input.technicianId,`${quantity} x ${request.part_number} held for dealer return; ${request.remaining} replacements requested.`),
  );
  await db.batch(statements);
  return {ok:true,partNumber:request.part_number,quantity};
}
