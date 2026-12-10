import { getPartCrossReferencesByPart } from './part-cross-references';

type PartRow = {
  id: number;
  part_number: string;
  description: string;
  quantity_on_hand: number;
  reorder_level: number;
  unit_cost: number | null;
  location: string | null;
  preferred_vendor_id: number | null;
  vendor_name: string | null;
  active: number;
};

type VendorRow = {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
};

type WarehouseStockRow = {
  id: number;
  part_id: number;
  warehouse_code: string;
  warehouse_name: string;
  quantity_on_hand: number;
  unit_of_measure: string | null;
  unit_cost: number | null;
  on_order: number;
  bin_location: string | null;
  warehouse_status: string | null;
};

type WarehouseRow = { id: number; code: string; name: string };
type WarehouseCatalogStatusRow = { part_id: number; warehouse_code: string; status: 'active'|'archived'|'removed' };
type WarehouseMinimumRow = { part_id: number; warehouse_code: string; minimum_quantity: number };
type EquipmentRow = { id: number; unit: string; category: string; equipment_type: string };
type PartEquipmentRow = { part_id: number; equipment_id: number; unit: string };

function finiteNumber(value: unknown, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export async function getInventoryData(db: D1Database, status: 'active'|'archived'|'all' = 'active') {
  const partWhere = status === 'archived'
    ? "WHERE p.active = 0 AND p.deleted_at IS NULL AND COALESCE(p.inventory_class,'stock')='stock'"
    : status === 'all'
      ? "WHERE p.deleted_at IS NULL AND COALESCE(p.inventory_class,'stock')='stock'"
      : "WHERE p.active = 1 AND p.deleted_at IS NULL AND COALESCE(p.inventory_class,'stock')='stock'";
  const [partsResult, vendorsResult, stockResult, warehousesResult, warehouseStatusesResult, minimumsResult, equipmentResult, partEquipmentResult] = await Promise.all([
    db.prepare(`
      SELECT p.id, p.part_number, p.description, p.quantity_on_hand, p.reorder_level,
             p.unit_cost, p.location, p.preferred_vendor_id, v.name AS vendor_name, p.active
      FROM parts p
      LEFT JOIN vendors v ON v.id = p.preferred_vendor_id
      ${partWhere}
      ORDER BY p.description, p.part_number
    `).all<PartRow>(),
    db.prepare('SELECT id, name, phone, email, notes FROM vendors WHERE COALESCE(active, 1) = 1 ORDER BY name').all<VendorRow>(),
    db.prepare(`
      SELECT s.id, s.part_id, w.code AS warehouse_code, w.name AS warehouse_name,
             s.quantity_on_hand, s.unit_of_measure, s.unit_cost, s.on_order, l.bin_location,
             COALESCE(cs.status,'active') AS warehouse_status
      FROM part_warehouse_stock s
      JOIN warehouses w ON w.id = s.warehouse_id
      LEFT JOIN part_warehouse_locations l ON l.part_id = s.part_id AND l.warehouse_id = s.warehouse_id
      LEFT JOIN part_warehouse_catalog_status cs ON cs.part_id=s.part_id AND cs.warehouse_id=s.warehouse_id
      WHERE w.active = 1
      ORDER BY s.part_id, w.name, s.variant_key
    `).all<WarehouseStockRow>(),
    db.prepare('SELECT id, code, name FROM warehouses WHERE active = 1 ORDER BY name').all<WarehouseRow>(),
    db.prepare(`
      SELECT cs.part_id,w.code AS warehouse_code,cs.status
      FROM part_warehouse_catalog_status cs
      JOIN warehouses w ON w.id=cs.warehouse_id
      WHERE w.active=1
    `).all<WarehouseCatalogStatusRow>(),
    db.prepare(`
      SELECT m.part_id, w.code AS warehouse_code, m.minimum_quantity
      FROM part_warehouse_minimums m
      JOIN warehouses w ON w.id = m.warehouse_id
      WHERE w.active = 1
      ORDER BY m.part_id, w.name
    `).all<WarehouseMinimumRow>(),
    db.prepare(`
      SELECT id, unit, category, equipment_type
      FROM equipment
      WHERE active = 1
      ORDER BY category, equipment_type, unit
    `).all<EquipmentRow>(),
    db.prepare(`
      SELECT pe.part_id, pe.equipment_id, e.unit
      FROM part_equipment pe
      JOIN equipment e ON e.id = pe.equipment_id
      WHERE e.active = 1
      ORDER BY pe.part_id, e.unit
    `).all<PartEquipmentRow>(),
  ]);
  const crossReferencesByPart = await getPartCrossReferencesByPart(db);

  const stockByPart = new Map<number, WarehouseStockRow[]>();
  for (const stock of stockResult.results) {
    const list = stockByPart.get(stock.part_id) ?? [];
    list.push(stock);
    stockByPart.set(stock.part_id, list);
  }

  const warehouseStatusByPart = new Map<number, Record<string,'active'|'archived'|'removed'>>();
  for (const row of warehouseStatusesResult.results) {
    const statuses = warehouseStatusByPart.get(row.part_id) ?? {};
    statuses[row.warehouse_code] = row.status;
    warehouseStatusByPart.set(row.part_id,statuses);
  }

  const minimumByPartWarehouse = new Map<string, number>();
  for (const minimum of minimumsResult.results) {
    minimumByPartWarehouse.set(`${minimum.part_id}:${minimum.warehouse_code}`, Number(minimum.minimum_quantity));
  }

  const equipmentByPart = new Map<number, { id: number; unit: string }[]>();
  for (const row of partEquipmentResult.results) {
    const list = equipmentByPart.get(row.part_id) ?? [];
    list.push({ id: row.equipment_id, unit: row.unit });
    equipmentByPart.set(row.part_id, list);
  }

  const parts = partsResult.results.map((row) => {
    const rows = stockByPart.get(row.id) ?? [];
    const warehouseStocks = rows.map((stock) => ({
      id: stock.id,
      warehouseCode: stock.warehouse_code,
      warehouseName: stock.warehouse_name,
      quantityOnHand: Number(stock.quantity_on_hand),
      unitOfMeasure: stock.unit_of_measure ?? '',
      unitCost: stock.unit_cost == null ? null : Number(stock.unit_cost),
      onOrder: Number(stock.on_order),
      binLocation: stock.bin_location ?? '',
      minimumQuantity: minimumByPartWarehouse.get(`${row.id}:${stock.warehouse_code}`) ?? null,
      warehouseStatus: stock.warehouse_status ?? 'active',
    }));
    const quantityOnHand = rows.length
      ? rows.reduce((sum, stock) => sum + Number(stock.quantity_on_hand), 0)
      : Number(row.quantity_on_hand);
    const warehouseSummary = rows.length
      ? warehouseStocks
          .filter((stock) => stock.quantityOnHand !== 0 || stock.onOrder !== 0)
          .map((stock) => `${stock.warehouseName}: ${stock.quantityOnHand}${stock.unitOfMeasure ? ` ${stock.unitOfMeasure}` : ''}`)
          .join(' | ')
      : '';
    const compatibleEquipment = equipmentByPart.get(row.id) ?? [];

    return {
      id: row.id,
      partNumber: row.part_number,
      description: row.description,
      quantityOnHand,
      reorderLevel: Number(row.reorder_level),
      unitCost: row.unit_cost == null ? null : Number(row.unit_cost),
      location: row.location ?? '',
      warehouseSummary,
      preferredVendorId: row.preferred_vendor_id,
      vendorName: row.vendor_name ?? '',
      active: Number(row.active) === 1,
      warehouseStocks,
      compatibleEquipment,
      compatibleEquipmentIds: compatibleEquipment.map((item) => item.id),
      crossReferences: crossReferencesByPart.get(row.id) ?? [],
      warehouseStatuses: warehouseStatusByPart.get(row.id) ?? {},
      lowStock: quantityOnHand <= Number(row.reorder_level),
    };
  });

  return {
    parts,
    warehouses: warehousesResult.results.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    equipment: equipmentResult.results.map((row) => ({
      id: row.id,
      unit: row.unit,
      category: row.category,
      equipmentType: row.equipment_type,
    })),
    vendors: vendorsResult.results.map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone ?? '',
      email: row.email ?? '',
      notes: row.notes ?? '',
    })),
    summary: {
      partCount: parts.length,
      lowStockCount: parts.filter((part) => part.lowStock).length,
      totalUnits: parts.reduce((sum, part) => sum + part.quantityOnHand, 0),
      inventoryValue: parts.reduce((sum, part) => sum + part.quantityOnHand * (part.unitCost ?? 0), 0),
    },
    updatedAt: new Date().toISOString(),
  };
}

export async function savePart(db: D1Database, body: Record<string, unknown>) {
  const partNumber = String(body.partNumber ?? '').trim();
  const description = String(body.description ?? '').trim();
  if (!partNumber || !description) throw new Error('Part number and description are required');
  const id = finiteNumber(body.id, 0);
  const vendorId = finiteNumber(body.preferredVendorId, 0) || null;
  const quantityOnHand = finiteNumber(body.quantityOnHand);
  const unitCost = body.unitCost === '' || body.unitCost == null ? null : finiteNumber(body.unitCost);
  const initialWarehouseCode = String(body.initialWarehouseCode ?? '').trim().toUpperCase();
  if (!id && quantityOnHand < 0) throw new Error('Initial inventory quantity cannot be negative.');
  if (!id && quantityOnHand > 0 && !initialWarehouseCode) throw new Error('Choose the warehouse holding the initial inventory quantity.');
  if (!id && initialWarehouseCode) {
    const warehouse = await db.prepare('SELECT id FROM warehouses WHERE code = ? AND active = 1').bind(initialWarehouseCode).first<{id:number}>();
    if (!warehouse) throw new Error('Initial inventory warehouse was not found.');
  }
  if (id > 0) {
    const editable = await db.prepare(`
      SELECT id FROM parts WHERE id=? AND COALESCE(inventory_class,'stock')='stock' AND deleted_at IS NULL
    `).bind(id).first<{id:number}>();
    if (!editable) throw new Error('This inventory item is no longer editable. Refresh Inventory and reopen the part before saving.');
  }
  // The database reserves part numbers across stock, one-time, archived and soft-deleted records.
  // Check both creates and edits so changing an existing part number never leaks a raw D1 UNIQUE error.
  const existing = await db.prepare(`
    SELECT id,part_number,description,COALESCE(inventory_class,'stock') AS inventory_class,deleted_at
    FROM parts
    WHERE UPPER(TRIM(part_number))=UPPER(?) AND id<>?
    LIMIT 1
  `).bind(partNumber,id).first<{id:number;part_number:string;description:string;inventory_class:string;deleted_at:string|null}>();
  if (existing) {
    if (existing.deleted_at) {
      throw new Error(`Part number ${existing.part_number} belongs to a deleted inventory record and is reserved to protect its history. Ask an administrator to review it before reusing this number.`);
    }
    if (existing.inventory_class === 'one_time') {
      throw new Error(`Part number ${existing.part_number} already exists as a one-time part (${existing.description}). Search Previous One-Time Parts on Parts Desk and use Convert to Inventory so its repair history stays together.`);
    }
    throw new Error(`Part number ${existing.part_number} is already assigned to a different inventory item: ${existing.description} (record #${existing.id}). Open that part or use a different number. No part or stock data was changed.`);
  }

  const values = [
    partNumber,
    description,
    id > 0 ? quantityOnHand : 0,
    finiteNumber(body.reorderLevel),
    vendorId,
    unitCost,
    String(body.location ?? '').trim(),
  ] as const;

  if (id > 0) {
    await db.batch([
      db.prepare(`
        UPDATE parts
        SET part_number = ?, description = ?, quantity_on_hand = ?, reorder_level = ?,
            preferred_vendor_id = ?, unit_cost = ?, location = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND COALESCE(inventory_class,'stock')='stock'
      `).bind(...values, id),
      db.prepare(`
        UPDATE parts
        SET quantity_on_hand = COALESCE((SELECT SUM(quantity_on_hand) FROM part_warehouse_stock WHERE part_id = ?),quantity_on_hand),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
          AND EXISTS (SELECT 1 FROM part_warehouse_stock WHERE part_id = ?)
      `).bind(id,id,id),
    ]);
    return { ok: true, id };
  }

  const statements = [
    db.prepare(`
      INSERT INTO parts (part_number, description, quantity_on_hand, reorder_level,
                         preferred_vendor_id, unit_cost, location, inventory_class)
      VALUES (?, ?, 0, ?, ?, ?, ?, 'stock')
    `).bind(partNumber,description,finiteNumber(body.reorderLevel),vendorId,unitCost,String(body.location ?? '').trim()),
  ];
  if (initialWarehouseCode) {
    statements.push(
      db.prepare(`
        INSERT INTO part_warehouse_stock(part_id,warehouse_id,variant_key,quantity_on_hand,unit_of_measure,unit_cost,on_order)
        SELECT p.id,w.id,'',?,'EA',?,0
        FROM parts p JOIN warehouses w ON w.code=? AND w.active=1
        WHERE p.part_number=? AND COALESCE(p.inventory_class,'stock')='stock'
      `).bind(quantityOnHand,unitCost,initialWarehouseCode,partNumber),
      db.prepare(`
        UPDATE parts
        SET quantity_on_hand=COALESCE((SELECT SUM(s.quantity_on_hand) FROM part_warehouse_stock s WHERE s.part_id=parts.id),0),
            updated_at=CURRENT_TIMESTAMP
        WHERE part_number=?
      `).bind(partNumber),
    );
  }
  await db.batch(statements);
  const created = await db.prepare("SELECT id FROM parts WHERE part_number=? AND COALESCE(inventory_class,'stock')='stock' AND deleted_at IS NULL").bind(partNumber).first<{id:number}>();
  if (!created?.id) throw new Error('Inventory item could not be created.');
  return { ok: true, id: Number(created.id) };
}

export async function savePartSettings(db: D1Database, body: Record<string, unknown>) {
  const partId = finiteNumber(body.partId, 0);
  if (!partId) throw new Error('Part is required');
  const part = await db.prepare('SELECT id FROM parts WHERE id = ? AND active = 1').bind(partId).first<{ id: number }>();
  if (!part) throw new Error('Part not found');

  const rawMinimums = Array.isArray(body.warehouseMinimums) ? body.warehouseMinimums : [];
  const minimums = rawMinimums
    .map((entry) => {
      const value = entry as Record<string, unknown>;
      const warehouseCode = String(value.warehouseCode ?? '').trim().toUpperCase();
      const raw = value.minimumQuantity;
      if (!warehouseCode || raw === '' || raw == null) return null;
      const minimumQuantity = Number(raw);
      if (!Number.isFinite(minimumQuantity) || minimumQuantity < 0) throw new Error('Minimum quantities must be zero or greater');
      return { warehouseCode, minimumQuantity };
    })
    .filter((entry): entry is { warehouseCode: string; minimumQuantity: number } => entry !== null);

  const equipmentIds = Array.isArray(body.equipmentIds)
    ? [...new Set(body.equipmentIds.map((value) => finiteNumber(value, 0)).filter((value) => value > 0))]
    : [];
  if (equipmentIds.length > 800) throw new Error('Too many equipment selections for one part');

  const minimumStatements = minimums.map((entry) => db.prepare(`
    INSERT INTO part_warehouse_minimums (part_id, warehouse_id, minimum_quantity, updated_at)
    SELECT ?, id, ?, CURRENT_TIMESTAMP FROM warehouses WHERE code = ? AND active = 1
    ON CONFLICT(part_id, warehouse_id) DO UPDATE SET
      minimum_quantity = excluded.minimum_quantity,
      updated_at = CURRENT_TIMESTAMP
  `).bind(partId, entry.minimumQuantity, entry.warehouseCode));

  await db.batch([
    db.prepare('DELETE FROM part_warehouse_minimums WHERE part_id = ?').bind(partId),
    ...minimumStatements,
    db.prepare('DELETE FROM part_equipment WHERE part_id = ?').bind(partId),
  ]);

  for (let offset = 0; offset < equipmentIds.length; offset += 80) {
    const chunk = equipmentIds.slice(offset, offset + 80);
    const placeholders = chunk.map(() => '?').join(',');
    await db.prepare(`
      INSERT OR IGNORE INTO part_equipment (part_id, equipment_id)
      SELECT ?, id FROM equipment
      WHERE active = 1 AND id IN (${placeholders})
    `).bind(partId, ...chunk).run();
  }

  return { ok: true, partId, minimumCount: minimums.length, equipmentCount: equipmentIds.length };
}

async function preferredStockRow(db: D1Database, partId: number, warehouseCode: string, minimum = 0) {
  return db.prepare(`
    SELECT s.id, s.quantity_on_hand, s.unit_cost, w.code AS warehouse_code
    FROM part_warehouse_stock s
    JOIN warehouses w ON w.id = s.warehouse_id
    WHERE s.part_id = ?
      AND (? = '' OR w.code = ?)
      AND s.quantity_on_hand >= ?
    ORDER BY s.quantity_on_hand DESC, CASE w.code WHEN 'CLARE' THEN 0 ELSE 1 END, s.id
    LIMIT 1
  `).bind(partId, warehouseCode, warehouseCode, minimum).first<{
    id: number;
    quantity_on_hand: number;
    unit_cost: number | null;
    warehouse_code: string;
  }>();
}

async function refreshFlatPartTotal(db: D1Database, partId: number) {
  await db.prepare(`
    UPDATE parts
    SET quantity_on_hand = COALESCE((SELECT SUM(quantity_on_hand) FROM part_warehouse_stock WHERE part_id = ?), quantity_on_hand),
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(partId, partId).run();
}

export async function adjustStock(db: D1Database, body: Record<string, unknown>) {
  const id = finiteNumber(body.id, 0);
  const delta = finiteNumber(body.delta, 0);
  const warehouseCode = String(body.warehouseCode ?? '').trim().toUpperCase();
  if (!id || !delta) throw new Error('Part and adjustment are required');

  let stock = await preferredStockRow(db, id, warehouseCode, delta < 0 ? Math.abs(delta) : 0);
  if (!stock && warehouseCode) throw new Error(`No available stock found in ${warehouseCode}.`);

  if (!stock) {
    stock = await preferredStockRow(db, id, '', delta < 0 ? Math.abs(delta) : 0);
  }

  if (!stock && delta > 0) {
    const code = warehouseCode || 'NO_WAREHOUSE';
    await db.prepare(`
      INSERT INTO part_warehouse_stock (part_id, warehouse_id, variant_key, quantity_on_hand, source_updated_at)
      VALUES (?, (SELECT id FROM warehouses WHERE code = ?), 'manual-adjustment', ?, NULL)
      ON CONFLICT(part_id, warehouse_id, variant_key) DO UPDATE SET
        quantity_on_hand = quantity_on_hand + excluded.quantity_on_hand,
        updated_at = CURRENT_TIMESTAMP
    `).bind(id, code, delta).run();
    await refreshFlatPartTotal(db, id);
    return { ok: true, id, warehouseCode: code };
  }

  if (!stock) throw new Error('Not enough stock available');
  await db.prepare(`
    UPDATE part_warehouse_stock
    SET quantity_on_hand = quantity_on_hand + ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(delta, stock.id).run();
  await refreshFlatPartTotal(db, id);
  return { ok: true, id, warehouseCode: stock.warehouse_code };
}

export async function saveVendor(db: D1Database, body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim();
  if (!name) throw new Error('Vendor name is required');
  const id = finiteNumber(body.id, 0);
  const values = [
    name,
    String(body.phone ?? '').trim(),
    String(body.email ?? '').trim(),
    String(body.notes ?? '').trim(),
  ] as const;

  if (id > 0) {
    await db.prepare('UPDATE vendors SET name = ?, phone = ?, email = ?, notes = ? WHERE id = ?')
      .bind(...values, id).run();
    return { ok: true, id };
  }

  const result = await db.prepare('INSERT INTO vendors (name, phone, email, notes) VALUES (?, ?, ?, ?)')
    .bind(...values).run();
  return { ok: true, id: result.meta.last_row_id };
}

export async function usePartOnRepair(db: D1Database, body: Record<string, unknown>) {
  const partId = finiteNumber(body.partId, 0);
  const quantity = finiteNumber(body.quantity, 0);
  const warehouseCode = String(body.warehouseCode ?? '').trim().toUpperCase();
  const repairMatch = String(body.repairId ?? '').match(/^repair-(\d+)$/);
  if (!partId || quantity <= 0 || !repairMatch) throw new Error('Repair, part, and positive quantity are required');
  const repairId = Number(repairMatch[1]);
  const part = await db.prepare('SELECT unit_cost FROM parts WHERE id = ?')
    .bind(partId).first<{ unit_cost: number | null }>();
  if (!part) throw new Error('Part not found');

  const stock = await preferredStockRow(db, partId, warehouseCode, quantity);
  if (!stock) throw new Error(warehouseCode ? `Not enough stock available in ${warehouseCode}.` : 'Not enough stock available');

  await db.batch([
    db.prepare(`
      UPDATE part_warehouse_stock
      SET quantity_on_hand = quantity_on_hand - ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND quantity_on_hand >= ?
    `).bind(quantity, stock.id, quantity),
    db.prepare('INSERT INTO repair_parts (repair_id, part_id, quantity, unit_cost, warehouse_stock_id) VALUES (?, ?, ?, ?, ?)')
      .bind(repairId, partId, quantity, stock.unit_cost ?? part.unit_cost, stock.id),
    db.prepare(`
      UPDATE parts
      SET quantity_on_hand = COALESCE((SELECT SUM(quantity_on_hand) FROM part_warehouse_stock WHERE part_id = ?), quantity_on_hand),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(partId, partId),
  ]);

  return { ok: true, partId, repairId, warehouseCode: stock.warehouse_code };
}

export async function removePartFromRepair(db: D1Database, body: Record<string, unknown>) {
  const usageId = finiteNumber(body.usageId, 0);
  if (!usageId) throw new Error('Attached part row is required');

  const usage = await db.prepare(`
    SELECT id, repair_id, part_id, quantity, warehouse_stock_id
    FROM repair_parts
    WHERE id = ?
  `).bind(usageId).first<{
    id: number;
    repair_id: number;
    part_id: number;
    quantity: number;
    warehouse_stock_id: number | null;
  }>();
  if (!usage) throw new Error('Attached part was not found');

  const requestedRepair = String(body.repairId ?? '').match(/^repair-(\d+)$/);
  if (requestedRepair && Number(requestedRepair[1]) !== usage.repair_id) throw new Error('Attached part does not belong to this repair');
  if (usage.warehouse_stock_id == null) {
    throw new Error('This older attachment does not record its source warehouse, so it cannot be safely returned automatically.');
  }

  await db.batch([
    db.prepare(`
      UPDATE part_warehouse_stock
      SET quantity_on_hand = quantity_on_hand + ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND part_id = ?
    `).bind(Number(usage.quantity), usage.warehouse_stock_id, usage.part_id),
    db.prepare('DELETE FROM repair_parts WHERE id = ?').bind(usage.id),
    db.prepare(`
      UPDATE parts
      SET quantity_on_hand = COALESCE((SELECT SUM(quantity_on_hand) FROM part_warehouse_stock WHERE part_id = ?), quantity_on_hand),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(usage.part_id, usage.part_id),
  ]);

  return { ok: true, usageId: usage.id, repairId: usage.repair_id, partId: usage.part_id };
}
