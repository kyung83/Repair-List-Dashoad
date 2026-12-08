import { normalizeWarehouseCode, resolveRepairWarehouse } from './parts-lifecycle';

function finite(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function cleanText(value: unknown) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 180);
}

async function optionalWarehouseCode(db:D1Database, repairId:number, fallbackYard:string, explicitWarehouseCode='') {
  const explicit=normalizeWarehouseCode(explicitWarehouseCode);
  if (explicit) {
    const warehouse=await db.prepare('SELECT code FROM warehouses WHERE code=? AND active=1')
      .bind(explicit)
      .first<{code:string}>();
    if (!warehouse) throw new Error(`${explicit} is not configured as an active parts warehouse.`);
    return warehouse.code;
  }
  try {
    const warehouse = await resolveRepairWarehouse(db, repairId, fallbackYard);
    return warehouse.code;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      message === 'This repair needs a recognized shop location before parts can be requested or used.' ||
      / is not configured as an active parts warehouse\.$/.test(message)
    ) {
      return '';
    }
    throw error;
  }
}

export type UnmatchedPartRequestView = {
  id:number;
  repairId:string;
  repairNumericId:number;
  requestedText:string;
  requestedQuantity:number;
  warehouseCode:string;
  unit:string;
  technicianId:number|null;
  assignedTo:string;
  priority:string;
  outOfService:boolean;
  createdAt:string;
  updatedAt:string;
  repairStatus:string;
  dealerName:string;dealerPartNumber:string;orderReference:string;expectedArrival:string;orderedAt:string;orderedBy:string;
};

export async function requestUnmatchedPart(
  db:D1Database,
  input:{repairId:number;requestedText:string;quantity:number;userId?:number|null;technicianId?:number|null;fallbackYard?:string;warehouseCode?:string},
) {
  const text = cleanText(input.requestedText);
  const quantity = finite(input.quantity);
  if (!Number.isInteger(input.repairId) || input.repairId <= 0) throw new Error('Repair was not found.');
  if (!text) throw new Error('Type the part number or description first.');
  if (quantity <= 0) throw new Error('Enter a positive quantity.');

  const repair = await db.prepare(`SELECT id, COALESCE(status,'') AS status FROM repairs WHERE id = ?`)
    .bind(input.repairId).first<{id:number;status:string}>();
  if (!repair) throw new Error('Repair was not found.');
  if (repair.status.toLowerCase().includes('complete')) throw new Error('Completed repairs cannot request parts.');

  const warehouseCode = await optionalWarehouseCode(db, input.repairId, input.fallbackYard ?? '', input.warehouseCode ?? '');
  const existing = await db.prepare(`
    SELECT id, requested_quantity, COALESCE(warehouse_code,'') AS warehouse_code
    FROM unmatched_part_requests
    WHERE repair_id = ? AND status = 'open' AND lower(trim(requested_text)) = lower(trim(?))
    ORDER BY id DESC LIMIT 1
  `).bind(input.repairId, text).first<{id:number;requested_quantity:number;warehouse_code:string}>();

  const effectiveWarehouseCode = warehouseCode || existing?.warehouse_code || '';
  let requestId = 0;
  if (existing) {
    await db.prepare(`
      UPDATE unmatched_part_requests
      SET requested_quantity = requested_quantity + ?, warehouse_code = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(quantity, effectiveWarehouseCode, existing.id).run();
    requestId = Number(existing.id);
  } else {
    const result = await db.prepare(`
      INSERT INTO unmatched_part_requests
        (repair_id, requested_text, requested_quantity, warehouse_code, requested_by_user_id, technician_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      input.repairId,
      text,
      quantity,
      effectiveWarehouseCode,
      input.userId ?? null,
      input.technicianId ?? null,
    ).run();
    requestId = Number(result.meta.last_row_id);
  }
  if (!requestId) throw new Error('Part request could not be saved.');

  const row = await db.prepare(`
    SELECT requested_quantity FROM unmatched_part_requests WHERE id = ?
  `).bind(requestId).first<{requested_quantity:number}>();

  return {
    ok:true,
    unmatchedPart:true,
    requestId,
    repairId:input.repairId,
    requestedText:text,
    requestedQuantity:finite(row?.requested_quantity),
    addedQuantity:quantity,
    warehouseCode:effectiveWarehouseCode,
  };
}

export async function getUnmatchedPartRequests(db:D1Database):Promise<UnmatchedPartRequestView[]> {
  const rows = await db.prepare(`
    SELECT q.id, q.repair_id, q.requested_text, q.requested_quantity, q.warehouse_code,
           q.created_at, q.updated_at,q.dealer_name,q.dealer_part_number,q.order_reference,q.expected_arrival,q.ordered_at,
           COALESCE(u.display_name,u.username,'') AS ordered_by,
           COALESCE(e.unit, '') AS unit, r.technician_id, COALESCE(r.status,'') AS repair_status,
           COALESCE(t.name, '') AS technician_name, COALESCE(r.priority, '2') AS priority,
           COALESCE(e.out_of_service, 0) AS out_of_service
    FROM unmatched_part_requests q
    JOIN repairs r ON r.id = q.repair_id
    LEFT JOIN app_users u ON u.id=q.ordered_by_user_id
    LEFT JOIN equipment e ON e.id = r.equipment_id
    LEFT JOIN technicians t ON t.id = r.technician_id
    WHERE q.status = 'open'
    ORDER BY COALESCE(e.out_of_service,0) DESC,
             CASE trim(COALESCE(r.priority,'2')) WHEN '1' THEN 0 WHEN '2' THEN 1 WHEN '3' THEN 2 ELSE 1 END,
             q.created_at ASC, q.id ASC
  `).all<{
    id:number;repair_id:number;requested_text:string;requested_quantity:number;warehouse_code:string;
    created_at:string;updated_at:string;unit:string;technician_id:number|null;technician_name:string;
    priority:string;out_of_service:number;repair_status:string;
    dealer_name:string;dealer_part_number:string;order_reference:string;expected_arrival:string;ordered_at:string;ordered_by:string;
  }>();

  return rows.results.map(row=>({
    id:Number(row.id),
    repairId:`repair-${row.repair_id}`,
    repairNumericId:Number(row.repair_id),
    requestedText:row.requested_text,
    requestedQuantity:finite(row.requested_quantity),
    warehouseCode:row.warehouse_code,
    unit:row.unit,
    technicianId:row.technician_id==null?null:Number(row.technician_id),
    assignedTo:row.technician_name,
    priority:row.priority,
    outOfService:Boolean(row.out_of_service),
    createdAt:row.created_at,
    updatedAt:row.updated_at,
    repairStatus:row.repair_status,
    dealerName:row.dealer_name,dealerPartNumber:row.dealer_part_number,orderReference:row.order_reference,
    expectedArrival:row.expected_arrival,orderedAt:row.ordered_at,orderedBy:row.ordered_by,
  }));
}

export async function handleUnmatchedPartRequest(db:D1Database, requestId:number, reason='') {
  if(!reason.trim())throw new Error('Enter why this request is being canceled.');
  const result = await db.prepare(`
    UPDATE unmatched_part_requests
    SET status='handled', close_reason=?, handled_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'open'
  `).bind(reason.trim().slice(0,300),requestId).run();
  if (Number(result.meta.changes ?? 0) === 0) throw new Error('Unmatched part request was not found or is already handled.');
  return {ok:true,requestId};
}


export async function matchUnmatchedPartRequestToCatalog(
  db:D1Database,
  input:{requestId:number;partId:number;warehouseCode?:string;userId?:number|null},
) {
  const requestId=Number(input.requestId??0);
  const partId=Number(input.partId??0);
  if(!Number.isInteger(requestId)||requestId<=0)throw new Error('Technician part request was not found.');
  if(!Number.isInteger(partId)||partId<=0)throw new Error('Choose the stocked inventory item.');

  const request=await db.prepare(`
    SELECT id,repair_id,requested_quantity,COALESCE(warehouse_code,'') AS warehouse_code,status
    FROM unmatched_part_requests
    WHERE id=?
  `).bind(requestId).first<{id:number;repair_id:number;requested_quantity:number;warehouse_code:string;status:string}>();
  if(!request)throw new Error('Technician part request was not found.');
  if(request.status!=='open')return {ok:true,requestId,alreadyHandled:true};

  const warehouseCode=normalizeWarehouseCode(input.warehouseCode||request.warehouse_code);
  if(!warehouseCode)throw new Error('Choose the warehouse that will supply this technician request.');
  const [warehouse,part,repair]=await Promise.all([
    db.prepare('SELECT id,code FROM warehouses WHERE code=? AND active=1').bind(warehouseCode).first<{id:number;code:string}>(),
    db.prepare("SELECT id,part_number FROM parts WHERE id=? AND active=1 AND deleted_at IS NULL").bind(partId).first<{id:number;part_number:string}>(),
    db.prepare("SELECT id,COALESCE(status,'') AS status FROM repairs WHERE id=?").bind(request.repair_id).first<{id:number;status:string}>(),
  ]);
  if(!warehouse)throw new Error('Selected parts warehouse is not active.');
  if(!part)throw new Error('Stocked inventory item was not found.');
  if(!repair||repair.status.toLowerCase().includes('complete'))throw new Error('Only open repairs can keep a part request.');

  const quantity=finite(request.requested_quantity);
  if(quantity<=0)throw new Error('Technician part request quantity is invalid.');

  await db.batch([
    db.prepare(`
      INSERT INTO repair_part_requests(repair_id,part_id,warehouse_id,requested_quantity,reserved_quantity,requested_by_user_id)
      VALUES(?,?,?,?,0,?)
      ON CONFLICT(repair_id,part_id,warehouse_id) DO UPDATE SET
        requested_quantity=MAX(repair_part_requests.requested_quantity,excluded.requested_quantity),
        status='open',closed_at=NULL,updated_at=CURRENT_TIMESTAMP
    `).bind(request.repair_id,partId,warehouse.id,quantity,input.userId??null),
    db.prepare(`
      UPDATE unmatched_part_requests
      SET status='handled',matched_part_id=?,handled_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND status='open'
    `).bind(partId,requestId),
  ]);

  return {
    ok:true,
    requestId,
    repairId:request.repair_id,
    partId,
    partNumber:part.part_number,
    warehouseCode:warehouse.code,
    requestedQuantity:quantity,
  };
}

