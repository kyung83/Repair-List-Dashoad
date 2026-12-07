-- An eligible tune-up belongs to the *real* shop visit that activates it.
-- No fleet-wide creation on migration. Old repairs/history remain unchanged.
CREATE TABLE IF NOT EXISTS tuneup_shop_visit_links (
 repair_id INTEGER PRIMARY KEY REFERENCES repairs(id),
 visit_repair_id INTEGER REFERENCES repairs(id),
 linked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tuneup_shop_visit_parent ON tuneup_shop_visit_links(visit_repair_id);
CREATE TABLE IF NOT EXISTS tuneup_shop_visit_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 repair_id INTEGER NOT NULL REFERENCES repairs(id),
 visit_repair_id INTEGER NOT NULL REFERENCES repairs(id),
 action TEXT NOT NULL CHECK(action IN ('attached','deferred')),
 user_id INTEGER,
 occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Active labor must never be abandoned when the main visit closes.
CREATE TRIGGER IF NOT EXISTS trg_tuneup_visit_close_stop_labor
BEFORE UPDATE OF status ON repairs
WHEN NEW.source IN ('manual','scheduled-pm','scheduled-annual','geotab-dvir','dvir-repair')
 AND lower(COALESCE(NEW.status,'')) LIKE '%complete%'
 AND lower(COALESCE(OLD.status,'')) NOT LIKE '%complete%'
 AND EXISTS (
  SELECT 1 FROM tuneup_shop_visit_links l JOIN repair_labor_timers t ON t.repair_id=l.repair_id
  WHERE l.visit_repair_id=NEW.id
 )
BEGIN
 SELECT RAISE(ABORT,'Stop labor on attached tune-up repairs before closing the shop visit.');
END;
-- A PM or annual cannot be signed off with unfinished attached tune-up work,
-- matching the existing Future Repairs PM/Annual checklist close guard.
CREATE TRIGGER IF NOT EXISTS trg_tuneup_maintenance_visit_close_guard
BEFORE UPDATE OF status ON repairs
WHEN NEW.source IN ('scheduled-pm','scheduled-annual')
 AND lower(COALESCE(NEW.status,'')) LIKE '%complete%'
 AND lower(COALESCE(OLD.status,'')) NOT LIKE '%complete%'
 AND EXISTS(
  SELECT 1 FROM tuneup_shop_visit_links l JOIN repairs child ON child.id=l.repair_id
  WHERE l.visit_repair_id=NEW.id
   AND lower(COALESCE(child.status,'')) NOT LIKE '%complete%'
   AND lower(COALESCE(child.status,'')) NOT LIKE '%cancel%'
 )
BEGIN
 SELECT RAISE(ABORT,'Finish or explicitly defer attached tune-up work before completing the PM or Annual.');
END;
-- Closing an ordinary repair/DVIR without finishing a tune-up returns it
-- to the next visit rather than losing it or resetting its service interval.
CREATE TRIGGER IF NOT EXISTS trg_tuneup_requeue_after_shop_visit
AFTER UPDATE OF status ON repairs
WHEN NEW.source IN ('manual','geotab-dvir','dvir-repair')
 AND lower(COALESCE(NEW.status,'')) LIKE '%complete%'
 AND lower(COALESCE(OLD.status,'')) NOT LIKE '%complete%'
BEGIN
 INSERT INTO tuneup_shop_visit_events(repair_id,visit_repair_id,action)
 SELECT child.id,NEW.id,'deferred' FROM tuneup_shop_visit_links l
 JOIN repairs child ON child.id=l.repair_id
 WHERE l.visit_repair_id=NEW.id
  AND lower(COALESCE(child.status,'')) NOT LIKE '%complete%'
  AND lower(COALESCE(child.status,'')) NOT LIKE '%cancel%';
 UPDATE repairs
 SET status='Deferred to Next PM',technician_id=NULL,updated_at=CURRENT_TIMESTAMP
 WHERE id IN (
  SELECT l.repair_id FROM tuneup_shop_visit_links l
  WHERE l.visit_repair_id=NEW.id
 )
 AND source='tuneup'
 AND lower(COALESCE(status,'')) NOT LIKE '%complete%'
 AND lower(COALESCE(status,'')) NOT LIKE '%cancel%';
 UPDATE tuneup_shop_visit_links SET visit_repair_id=NULL
 WHERE visit_repair_id=NEW.id
 AND repair_id IN(SELECT id FROM repairs WHERE source='tuneup' AND status='Deferred to Next PM');
END;
-- Keep the attached technician in sync with the active shop visit.
CREATE TRIGGER IF NOT EXISTS trg_tuneup_visit_follow_technician
AFTER UPDATE OF technician_id ON repairs
WHEN NEW.source IN ('manual','scheduled-pm','scheduled-annual','geotab-dvir','dvir-repair')
 AND NEW.technician_id IS NOT OLD.technician_id
 AND lower(COALESCE(NEW.status,'')) NOT LIKE '%complete%'
BEGIN
 UPDATE repairs SET technician_id=NEW.technician_id,
 status=CASE WHEN NEW.technician_id IS NULL AND status='Assigned' THEN 'New'
             WHEN NEW.technician_id IS NOT NULL AND status='New' THEN 'Assigned'
             ELSE status END,
 updated_at=CURRENT_TIMESTAMP
 WHERE source='tuneup' AND id IN(
 SELECT repair_id FROM tuneup_shop_visit_links WHERE visit_repair_id=NEW.id
 )
 AND lower(COALESCE(status,'')) NOT LIKE '%complete%'
 AND lower(COALESCE(status,'')) NOT LIKE '%cancel%'
 AND NOT EXISTS (SELECT 1 FROM repair_labor_timers t WHERE t.repair_id=repairs.id);
END;
