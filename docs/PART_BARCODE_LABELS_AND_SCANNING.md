# Northern Maintenance — Parts Barcodes & Labels

## What was added (without duplicating Inventory)

Existing owners stay intact:
- **Inventory:** `/inventory` and existing `/api/inventory`; all part numbers, warehouse bins, stock, cross-references, and archive rules are unchanged.
- **Labels:** `/inventory/labels`, linked from Inventory and Setup Home. Reads the existing active stocked inventory catalog and creates printable shelf or part labels. No new stock tables.
- **Technician:** **My Work → Part Lookup → SCAN PART** (existing `app/shop/technician-repair-tools-v2.tsx`). Scanner finds a part, then technician confirms quantity and clicks the same **APPLY PART** / **REQUEST PART** button as manual lookup.
- **Work orders / stock posting:** Existing `POST /api/shop` with `action:"usePart"`; the existing `applyPartToRepair`, shortages, idempotent inventory operations, part costs, and warehouse permissions remain the only way to change stock.

## Print a single label
1. Open **Parts → Inventory**.
2. On the part's row, click **Print Label**. The part and warehouse are preselected.
3. Choose **2.25 × 1.25** thermal, **3 × 2** thermal, or **30-up letter label sheet**.
4. Choose copies and whether to print the bin location.
5. Click **Print Labels**, choose your printer, set scaling to **100%/Actual Size**, and print one sample first.

## Print many labels
1. Open **Print Barcode Labels** at the top of Inventory, or find **Barcode Labels** in Setup Home.
2. Choose a specific warehouse (Clare, Cadillac, etc.). Labels display that warehouse's bin location.
3. Search by part number, description, or bin. Select matching or tick individual parts; **selected labels are automatically sorted by physical row/shelf, then part number**. Parts with no bin location appear last.
4. To label an entire warehouse, click **Prepare all labels by bin** (a separate, deliberate print mode). Click **Print batch 1**, apply that group to the shelves, then click **Next batch** and print the next. The search box does not restrict this mode; it includes every active, tracked part in the selected warehouse.
5. Batches contain up to **300 physical labels** (copies count toward the limit), with no 200-part selection limit for whole-warehouse printing. Do not click Print All without checking the chosen warehouse and printer first. You can return to checked parts at any time.
6. The browser remembers your last label size on that device.

## Technician use
1. Open the specific truck/trailer repair in **My Work**.
2. Under **Part Lookup**, tap **Use camera** on a compatible device, or click inside the scan box and scan with a standard Bluetooth/USB keyboard-emulating barcode scanner.
3. The barcode selects the matching part in the existing lookup.
4. Check warehouse and quantity, then tap **Apply Part**. That single existing operation charges the repair and reduces the assigned warehouse's stock.
5. If no stock is available, the current shortage/request workflow is used, not an alternate barcode stock ledger.

**Critical:** Scanning a barcode never automatically deducts inventory. A confirmed part-use transaction is required.

## Stable barcode format
The internally printed Code 39 value is **`NL-P-<existing-part-ID>`** (for example `NL-P-123`). It is independent of manufacturer number, description, and bin location. Barcodes are generated from existing immutable database part IDs; no extra barcode IDs, labels inventory, or new parts catalog are created.

Manufacturer UPC/EAN or other vendor codes work only if their decoded value matches an existing part number or existing cross-reference. Configure those in **Inventory → Part Details → Cross-References**. Ambiguous matches are refused instead of guessing or charging the wrong part.

## Browser compatibility
The **Use camera** button first uses the browser's `BarcodeDetector` when available. On iPhone/iPad Safari and browsers without that API, it automatically loads a bundled ZXing barcode decoder and scans from the same rear-camera video stream. No external barcode processing service is used. Grant camera permission when prompted. Barcode scanning only looks up a part; the technician still confirms **Apply Part** to change inventory. Camera access and printed-label scan quality must be checked on each device; Bluetooth/USB scanning and typed codes remain available as backups.

## Stock and security boundaries
- Labels are printed only for active, warehouse-tracked stocked parts. One-time/non-stock purchases remain in their existing Parts Desk workflow.
- Each technician's assigned parts warehouse is enforced on the server as before. The scan flow must **never** substitute another yard's quantity when their warehouse has no stock.
- No printer device credentials, new external API calls, or separate barcode inventory transactions are needed.
- Printing does not alter inventory quantities, pricing, receiving, or repair history.
- Returning an unused part still uses the existing work-order correction/return flow.

## Future phase (not part of this change)
Receiving, transfers, and stock-count scanning could reuse this resolver later, but must call each existing operation. They are **not yet** barcode-enabled by these changes.
