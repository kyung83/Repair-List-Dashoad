-- Differential and power steering services are independent components.
-- D1 applies this migration in one transaction. Defer FK checks until that
-- transaction commits; PRAGMA foreign_keys=OFF cannot disable D1 enforcement.
PRAGMA defer_foreign_keys = ON;

-- Keep the existing group IDs. Other general-maintenance groups stay general.
CREATE TABLE _tuneup_fluid_kind_map_0188 (
 group_id INTEGER PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('differential','power_steering'))
);
INSERT INTO _tuneup_fluid_kind_map_0188(group_id,kind)
SELECT id,CASE lower(trim(name))
 WHEN 'differential fluid' THEN 'differential'
 WHEN 'power steering' THEN 'power_steering'
END
FROM tuneup_component_groups
WHERE kind='general' AND lower(trim(name)) IN ('differential fluid','power steering');

-- External triggers must not refer to a missing table during a rebuild.
DROP TRIGGER tuneup_cycle_requires_assignment;
DROP TRIGGER tuneup_assignment_requires_resolved_work;
DROP TRIGGER tuneup_record_completed_service;
DROP TRIGGER tuneup_apply_physical_replacement;

CREATE TABLE tuneup_component_groups_0188 (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 kind TEXT NOT NULL CHECK(kind IN ('engine','transmission','air_dryer','heater','general','starting_batteries','agm_batteries','differential','power_steering')),
 name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name))>0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 UNIQUE(kind,name)
);
CREATE TABLE _tuneup_fluid_groups_0188 AS
SELECT g.id,COALESCE(m.kind,g.kind) AS kind,g.name,g.active
FROM tuneup_component_groups g
LEFT JOIN _tuneup_fluid_kind_map_0188 m ON m.group_id=g.id;

CREATE TABLE _tuneup_fluid_group_sequence_0188 AS
SELECT seq FROM sqlite_sequence WHERE name='tuneup_component_groups';

-- All inbound group references use NO ACTION, not ON DELETE CASCADE.
-- Recreate the original name instead of renaming the old parent table, so
-- SQLite does not retarget rules/history foreign keys to a temporary name.
DROP TABLE tuneup_component_groups;
ALTER TABLE tuneup_component_groups_0188 RENAME TO tuneup_component_groups;
-- Insert after restoring the original parent name so SQLite also resolves its
-- deferred FK counters; renaming an already populated replacement is not enough.
INSERT INTO tuneup_component_groups(id,kind,name,active)
SELECT * FROM _tuneup_fluid_groups_0188;
DROP TABLE _tuneup_fluid_groups_0188;

-- Preserve the AUTOINCREMENT high-water mark, including previously deleted IDs.
UPDATE sqlite_sequence
SET seq=MAX(seq,COALESCE((SELECT seq FROM _tuneup_fluid_group_sequence_0188),0))
WHERE name='tuneup_component_groups';
INSERT INTO sqlite_sequence(name,seq)
SELECT 'tuneup_component_groups',seq FROM _tuneup_fluid_group_sequence_0188
WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='tuneup_component_groups');
DROP TABLE _tuneup_fluid_group_sequence_0188;

CREATE TABLE equipment_tuneup_components_0188 (
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 kind TEXT NOT NULL CHECK(kind IN ('engine','transmission','air_dryer','heater','general','starting_batteries','agm_batteries','differential','power_steering')),
 group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(equipment_id,kind)
);
INSERT INTO equipment_tuneup_components_0188(equipment_id,kind,group_id,assigned_at)
SELECT a.equipment_id,COALESCE(m.kind,a.kind),a.group_id,a.assigned_at
FROM equipment_tuneup_components a
LEFT JOIN _tuneup_fluid_kind_map_0188 m ON m.group_id=a.group_id;
DROP TABLE equipment_tuneup_components;
ALTER TABLE equipment_tuneup_components_0188 RENAME TO equipment_tuneup_components;

-- Retain original history IDs, actors, groups and times. A classification
-- correction is not a replacement and must not reset an assignment generation.
UPDATE tuneup_component_assignment_history
SET kind=CASE
 WHEN new_group_id IN (SELECT group_id FROM _tuneup_fluid_kind_map_0188)
  THEN (SELECT m.kind FROM _tuneup_fluid_kind_map_0188 m WHERE m.group_id=new_group_id)
 ELSE (SELECT m.kind FROM _tuneup_fluid_kind_map_0188 m WHERE m.group_id=old_group_id)
END
WHERE kind='general' AND (
 new_group_id IN (SELECT group_id FROM _tuneup_fluid_kind_map_0188)
 OR (
  old_group_id IN (SELECT group_id FROM _tuneup_fluid_kind_map_0188)
  AND EXISTS(SELECT 1 FROM tuneup_component_groups g WHERE g.id=new_group_id AND g.kind<>'general')
 )
);
-- The second case carries forward departing-General markers created by the
-- battery migration when a legacy fluid group had been replaced by a battery
-- group. Their destination's battery history remains unchanged.

-- An older switch between groups now classified as different components must
-- remain a change marker for BOTH components. Keep the original event under
-- its destination kind and retain a copy under its departing kind. Otherwise
-- a later assignment could incorrectly reuse an imported pre-change baseline.
INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by,changed_at)
SELECT h.equipment_id,old_group.kind,h.old_group_id,h.new_group_id,h.changed_by,h.changed_at
FROM tuneup_component_assignment_history h
JOIN tuneup_component_groups old_group ON old_group.id=h.old_group_id
JOIN tuneup_component_groups new_group ON new_group.id=h.new_group_id
WHERE (h.old_group_id IN (SELECT group_id FROM _tuneup_fluid_kind_map_0188)
    OR h.new_group_id IN (SELECT group_id FROM _tuneup_fluid_kind_map_0188))
 AND h.kind=new_group.kind
 AND old_group.kind<>new_group.kind
 AND NOT EXISTS(
  SELECT 1 FROM tuneup_component_assignment_history prior
  WHERE prior.equipment_id=h.equipment_id AND prior.kind=old_group.kind
    AND prior.old_group_id IS h.old_group_id AND prior.new_group_id=h.new_group_id
    AND prior.changed_by=h.changed_by AND prior.changed_at=h.changed_at
 );

UPDATE tuneup_component_replacements
SET kind=(SELECT m.kind FROM _tuneup_fluid_kind_map_0188 m WHERE m.group_id=new_group_id)
WHERE kind='general' AND new_group_id IN (SELECT group_id FROM _tuneup_fluid_kind_map_0188);

DROP TABLE _tuneup_fluid_kind_map_0188;

-- Restore the existing integrity guarantees with the original trigger names.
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

-- Leave deferred checking enabled; committing the migration enforces it.
PRAGMA foreign_key_check;
