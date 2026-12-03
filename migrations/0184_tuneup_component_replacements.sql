CREATE TABLE IF NOT EXISTS tuneup_component_replacements (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 kind TEXT NOT NULL,
 old_group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 new_group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 old_assignment_at TEXT NOT NULL,
 new_assignment_at TEXT NOT NULL UNIQUE,
 installed_date TEXT NOT NULL,
 installed_mileage INTEGER NOT NULL CHECK(installed_mileage>=0),
 serial_number TEXT,
 notes TEXT NOT NULL,
 recorded_by INTEGER NOT NULL,
 recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tuneup_replacement_equipment ON tuneup_component_replacements(equipment_id,kind,recorded_at);
CREATE TABLE IF NOT EXISTS tuneup_replacement_baselines (
 replacement_id INTEGER NOT NULL REFERENCES tuneup_component_replacements(id),
 rule_id INTEGER NOT NULL REFERENCES tuneup_component_rules(id),
 PRIMARY KEY(replacement_id,rule_id)
);
CREATE TRIGGER IF NOT EXISTS tuneup_apply_physical_replacement
AFTER INSERT ON tuneup_component_replacements
BEGIN
 UPDATE equipment_tuneup_components SET group_id=NEW.new_group_id,assigned_at=NEW.new_assignment_at
 WHERE equipment_id=NEW.equipment_id AND kind=NEW.kind AND group_id=NEW.old_group_id AND assigned_at=NEW.old_assignment_at;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Component assignment changed') END;
 INSERT INTO tuneup_component_assignment_history(equipment_id,kind,old_group_id,new_group_id,changed_by)
 VALUES(NEW.equipment_id,NEW.kind,NEW.old_group_id,NEW.new_group_id,NEW.recorded_by);
END;
