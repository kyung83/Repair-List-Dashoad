# Northern Maintenance — Self-Service Control Center

**Canonical entry:** `/setup-center` (the existing Setup Home, not another settings application).

## Rules that keep it simple
1. **One source of truth:** A setting is edited in its existing owner screen. Setup Home is a searchable directory; it never writes duplicate preference records.
2. **One link per destination:** A destination may appear only once in the Setup Home catalog. The page filters duplicate hrefs as a safety net; regression tests reject duplicates at source.
3. **Keep manager and administrator permissions intact:** Admin paths are admin-only in the gateway and not shown to managers. Dangerous actions are labeled advanced.
4. **Reuse existing backend APIs and tables:** Don't add a second repair-type, maintenance, inventory, vendor, personnel or notification configuration store.
5. **Operational workflows are not settings:** Repair Board, Parts Desk, receiving work, breakdown management, ready-to-bill queues, and technician work do not become extra settings screens just to fill a category.
6. **Keep changes small:** When a legitimate new adjustable preference is needed, add a validated option to its current owner UI and store it in the existing settings/source table. Include permission checks and audit history for impactful options.

## Catalog: controls already implemented
- **Maintenance Setup:** PM schedule, Custom PM Builder, Tune-Up Setup, Tune-Up Due & Baselines, Tune-Up Automation, PM & Annual Checklists, Annual Schedule Setup, PM Kits, Repair Types, Indirect Labor Categories, Shop Duties.
- **Parts Setup:** Parts Warehouses, Inventory (min/max, bins and suppliers), Transfers & Cross-Refs.
- **Breakdown & Operations:** Breakdown Setup, Breakdown Vendors, Yard Check API keys, Breakdown Email, Breakdown Texting.
- **Users & Fleet Connections:** Master Equipment, Users & Access (including technician shifts), Fleet / Geotab Health, Device Assignments, Identity & Mileage, Geotab Connection, Geotab Refresh Settings.
- **Billing Setup:** Customers & Rates (the invoice settings tab).
- **Advanced Admin:** Duplicate Units, History Import, Go-Live Cutover.

The catalog includes the already existing tune-up automation and baseline screens; these were previously harder to find. It does not create duplicate forms or APIs for any of these.

## Scope boundaries
This is the first self-service *directory and control point*, not a claim that every line of source code is editable without development. Examples of rules that still need a deliberate product design before self-service include hard-coded operational email recipients, behavior changes to driver receipt requirements, Geotab data governance, and additions to the repair lifecycle. Present these as work to add to the current owning screen, never as a generic free-form toggle that does nothing.

## Adding a new setting later
1. Search Setup Home and the current code for an existing owner screen and setting.
2. If one exists, add the control there; add synonyms/description to the Setup Home entry only if its discoverability is weak.
3. If truly new, implement it once in the current owner's API/data model, with validation, role checks, helpful error messages, and history/rollback for risky changes.
4. Add exactly one Setup Home link only if there is a genuinely new destination.
5. Include a regression test for runtime behavior, permission boundaries, and catalog duplication.
6. Keep the main sidebar clean: Setup Home is the single settings entry.

## Geotab scheduling
The Geotab GPS, yard and city/customer-zone interval is already adjustable at `/admin/geotab-refresh`; default is 120 minutes. DVIR/fleet/tune-up processes and the 30-minute roadside check run independently. Do not create a second schedule preference on Setup Home.
