-- Component kinds are stable catalog keys so managers can add independent
-- services without another schema rebuild. Existing assignments and service
-- evidence retain their exact identities and assignment generations.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE tuneup_component_types (
 kind TEXT PRIMARY KEY NOT NULL CHECK(length(trim(kind))>0),
 label TEXT NOT NULL COLLATE NOCASE UNIQUE
   CHECK(label=trim(label) AND length(label) BETWEEN 1 AND 120),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 sort_order INTEGER NOT NULL DEFAULT 1000,
 created_by INTEGER,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_by INTEGER,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO tuneup_component_types(kind,label,sort_order) VALUES
 ('engine','Engine',10),
 ('transmission','Transmission',20),
 ('air_dryer','Air dryer',30),
 ('heater','Auxiliary heater',40),
 ('starting_batteries','Starting batteries',50),
 ('agm_batteries','AGM batteries',60),
 ('power_steering','Power steering',70),
 ('differential','Differential fluid',80),
 ('general','General maintenance',90);

-- External triggers must not refer to a missing table during the rebuild.
DROP TRIGGER tuneup_cycle_requires_assignment;
DROP TRIGGER tuneup_assignment_requires_resolved_work;
DROP TRIGGER tuneup_record_completed_service;
DROP TRIGGER tuneup_apply_physical_replacement;

CREATE TABLE tuneup_component_groups_0189 (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 kind TEXT NOT NULL REFERENCES tuneup_component_types(kind),
 name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name))>0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 UNIQUE(kind,name)
);
CREATE TABLE _tuneup_catalog_groups_0189 AS
SELECT id,kind,name,active FROM tuneup_component_groups;
CREATE TABLE _tuneup_catalog_group_sequence_0189 AS
SELECT seq FROM sqlite_sequence WHERE name='tuneup_component_groups';

-- All inbound group references use NO ACTION. Restore the original parent name
-- before inserting rows so SQLite resolves deferred FK counters at COMMIT.
DROP TABLE tuneup_component_groups;
ALTER TABLE tuneup_component_groups_0189 RENAME TO tuneup_component_groups;
INSERT INTO tuneup_component_groups(id,kind,name,active)
SELECT id,kind,name,active FROM _tuneup_catalog_groups_0189;
DROP TABLE _tuneup_catalog_groups_0189;

-- Retain IDs that were consumed and subsequently deleted as well as live IDs.
UPDATE sqlite_sequence
SET seq=MAX(seq,COALESCE((SELECT seq FROM _tuneup_catalog_group_sequence_0189),0))
WHERE name='tuneup_component_groups';
INSERT INTO sqlite_sequence(name,seq)
SELECT 'tuneup_component_groups',seq FROM _tuneup_catalog_group_sequence_0189
WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='tuneup_component_groups');
DROP TABLE _tuneup_catalog_group_sequence_0189;

CREATE TABLE equipment_tuneup_components_0189 (
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 kind TEXT NOT NULL REFERENCES tuneup_component_types(kind),
 group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(equipment_id,kind)
);
INSERT INTO equipment_tuneup_components_0189(equipment_id,kind,group_id,assigned_at)
SELECT equipment_id,kind,group_id,assigned_at FROM equipment_tuneup_components;
DROP TABLE equipment_tuneup_components;
ALTER TABLE equipment_tuneup_components_0189 RENAME TO equipment_tuneup_components;

ALTER TABLE tuneup_component_rules ADD COLUMN version TEXT NOT NULL DEFAULT '1';

-- A receipt and all guarded writes share one D1 batch. A failed snapshot guard
-- inserts verified=0 and aborts the transaction; successful retries reuse the
-- stored result instead of repeating assignments or audit entries.
CREATE TABLE tuneup_configuration_requests (
 request_id TEXT PRIMARY KEY NOT NULL,
 user_id INTEGER NOT NULL,
 action TEXT NOT NULL,
 payload_hash TEXT NOT NULL,
 result_json TEXT NOT NULL,
 verified INTEGER NOT NULL CHECK(verified=1),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE tuneup_configuration_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 action TEXT NOT NULL,
 details TEXT NOT NULL,
 request_id TEXT REFERENCES tuneup_configuration_requests(request_id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX tuneup_configuration_events_request
ON tuneup_configuration_events(request_id);

-- Verified service history is scoped to one rule and assignment generation.
-- It is not a physical component replacement and does not change assigned_at.
CREATE TABLE tuneup_verified_baselines (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 rule_id INTEGER NOT NULL REFERENCES tuneup_component_rules(id),
 assignment_at TEXT NOT NULL,
 service_date TEXT,
 mileage INTEGER CHECK(mileage>=0),
 notes TEXT NOT NULL CHECK(length(trim(notes))>0),
 version TEXT NOT NULL,
 verified_by INTEGER NOT NULL,
 verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(equipment_id,rule_id,assignment_at),
 CHECK(service_date IS NOT NULL OR mileage IS NOT NULL)
);

-- Preserve existing completion, replacement and open-work guarantees exactly.
CREATE TRIGGER tuneup_cycle_requires_assignment
BEFORE INSERT ON tuneup_repair_cycles
WHEN NEW.assignment_at IS NULL OR NOT EXISTS(
 SELECT 1 FROM equipment_tuneup_components a
 JOIN tuneup_component_rules r ON r.group_id=a.group_id
 WHERE a.equipment_id=NEW.equipment_id AND r.id=NEW.rule_id
   AND a.assigned_at=NEW.assignment_at
)
BEGIN
 SELECT RAISE(ABORT,'Tune-up component assignment changed; refresh before creating work.');
END;

CREATE TRIGGER tuneup_assignment_requires_resolved_work
BEFORE UPDATE OF group_id,assigned_at ON equipment_tuneup_components
WHEN (NEW.group_id<>OLD.group_id OR NEW.assigned_at<>OLD.assigned_at)
 AND EXISTS(
  SELECT 1 FROM tuneup_repair_cycles c
  JOIN tuneup_component_rules r ON r.id=c.rule_id
  JOIN tuneup_component_groups g ON g.id=r.group_id
  JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
  WHERE c.equipment_id=OLD.equipment_id AND g.kind=OLD.kind
    AND lower(p.status) NOT LIKE '%complete%'
    AND lower(p.status) NOT LIKE '%cancel%'
 )
BEGIN
 SELECT RAISE(ABORT,'Resolve outstanding linked tune-up repairs before changing this component.');
END;

CREATE TRIGGER tuneup_record_completed_service
AFTER UPDATE OF status ON repairs
WHEN NEW.status='Completed' AND OLD.status<>'Completed' AND NEW.source='tuneup'
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM tuneup_completion_intents i
  JOIN tuneup_repair_cycles c ON c.repair_id=i.repair_id
   AND c.equipment_id=i.equipment_id AND c.rule_id=i.rule_id
   AND c.assignment_at=i.assignment_at
  JOIN tuneup_component_rules r ON r.id=c.rule_id
  JOIN equipment_tuneup_components a ON a.equipment_id=c.equipment_id
   AND a.group_id=r.group_id AND a.assigned_at=c.assignment_at
  WHERE i.repair_id=NEW.id AND i.equipment_id=NEW.equipment_id
 ) THEN RAISE(ABORT,'Tune-up completion requires verified service date, mileage and original component assignment') END;

 INSERT INTO tuneup_service_completions(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by)
 SELECT i.repair_id,i.equipment_id,i.rule_id,i.assignment_at,i.service_date,i.mileage,i.completed_by
 FROM tuneup_completion_intents i WHERE i.repair_id=NEW.id
 ON CONFLICT(repair_id) DO NOTHING;
 DELETE FROM tuneup_completion_intents WHERE repair_id=NEW.id;
END;

CREATE TRIGGER tuneup_apply_physical_replacement
AFTER INSERT ON tuneup_component_replacements
BEGIN
 UPDATE equipment_tuneup_components SET group_id=NEW.new_group_id,assigned_at=NEW.new_assignment_at
 WHERE equipment_id=NEW.equipment_id AND kind=NEW.kind AND group_id=NEW.old_group_id AND assigned_at=NEW.old_assignment_at;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Component assignment changed') END;
 INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by)
 VALUES(NEW.equipment_id,NEW.kind,NEW.old_group_id,NEW.new_group_id,NEW.recorded_by);
END;

-- Imported records identify services by normalized item name. A newly created
-- independent component must not inherit another kind's imported evidence.
-- Existing rules are retained; interval-only edits never reclassify history.
CREATE TRIGGER tuneup_rule_name_requires_same_kind_insert
BEFORE INSERT ON tuneup_component_rules
WHEN EXISTS(
 SELECT 1 FROM tuneup_component_rules r
 JOIN tuneup_component_groups existing_group ON existing_group.id=r.group_id
 JOIN tuneup_component_groups new_group ON new_group.id=NEW.group_id
 WHERE lower(trim(r.item_name))=lower(trim(NEW.item_name))
   AND existing_group.kind<>new_group.kind
)
BEGIN
 SELECT RAISE(ABORT,'This service name already belongs to another component type.');
END;

CREATE TRIGGER tuneup_rule_name_requires_same_kind_update
BEFORE UPDATE OF item_name,group_id ON tuneup_component_rules
WHEN (lower(trim(NEW.item_name))<>lower(trim(OLD.item_name)) OR NEW.group_id<>OLD.group_id)
 AND EXISTS(
  SELECT 1 FROM tuneup_component_rules r
  JOIN tuneup_component_groups existing_group ON existing_group.id=r.group_id
  JOIN tuneup_component_groups new_group ON new_group.id=NEW.group_id
  WHERE r.id<>OLD.id AND lower(trim(r.item_name))=lower(trim(NEW.item_name))
    AND existing_group.kind<>new_group.kind
 )
BEGIN
 SELECT RAISE(ABORT,'This service name already belongs to another component type.');
END;

CREATE TRIGGER tuneup_verified_baseline_requires_current_assignment_insert
BEFORE INSERT ON tuneup_verified_baselines
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM equipment_tuneup_components a
  JOIN tuneup_component_rules r ON r.group_id=a.group_id
  WHERE a.equipment_id=NEW.equipment_id AND r.id=NEW.rule_id
    AND a.assigned_at=NEW.assignment_at
 ) THEN RAISE(ABORT,'Tune-up component assignment changed; refresh before verifying service history.') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM tuneup_component_replacements p
  JOIN tuneup_component_rules r ON r.group_id=p.new_group_id
  WHERE p.equipment_id=NEW.equipment_id AND r.id=NEW.rule_id
    AND p.new_assignment_at=NEW.assignment_at
    AND ((NEW.service_date IS NOT NULL AND NEW.service_date<p.installed_date)
      OR (NEW.mileage IS NOT NULL AND NEW.mileage<p.installed_mileage))
 ) THEN RAISE(ABORT,'Verified service history cannot precede the recorded component installation.') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM tuneup_repair_cycles c
  JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
  WHERE c.equipment_id=NEW.equipment_id AND c.rule_id=NEW.rule_id
    AND lower(p.status) NOT LIKE '%complete%'
    AND lower(p.status) NOT LIKE '%cancel%'
 ) THEN RAISE(ABORT,'Resolve outstanding linked tune-up repairs before verifying service history.') END;
END;

CREATE TRIGGER tuneup_verified_baseline_requires_current_assignment_update
BEFORE UPDATE ON tuneup_verified_baselines
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM equipment_tuneup_components a
  JOIN tuneup_component_rules r ON r.group_id=a.group_id
  WHERE a.equipment_id=NEW.equipment_id AND r.id=NEW.rule_id
    AND a.assigned_at=NEW.assignment_at
 ) THEN RAISE(ABORT,'Tune-up component assignment changed; refresh before verifying service history.') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM tuneup_component_replacements p
  JOIN tuneup_component_rules r ON r.group_id=p.new_group_id
  WHERE p.equipment_id=NEW.equipment_id AND r.id=NEW.rule_id
    AND p.new_assignment_at=NEW.assignment_at
    AND ((NEW.service_date IS NOT NULL AND NEW.service_date<p.installed_date)
      OR (NEW.mileage IS NOT NULL AND NEW.mileage<p.installed_mileage))
 ) THEN RAISE(ABORT,'Verified service history cannot precede the recorded component installation.') END;
 SELECT CASE WHEN EXISTS(
  SELECT 1 FROM tuneup_repair_cycles c
  JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
  WHERE c.equipment_id=NEW.equipment_id AND c.rule_id=NEW.rule_id
    AND lower(p.status) NOT LIKE '%complete%'
    AND lower(p.status) NOT LIKE '%cancel%'
 ) THEN RAISE(ABORT,'Resolve outstanding linked tune-up repairs before verifying service history.') END;
END;

-- D1 commits the migration atomically with deferred FK enforcement enabled.
PRAGMA foreign_key_check;
