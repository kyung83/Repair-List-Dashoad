CREATE TABLE IF NOT EXISTS tuneup_service_completions (
 repair_id INTEGER PRIMARY KEY REFERENCES repairs(id),
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 rule_id INTEGER NOT NULL REFERENCES tuneup_component_rules(id),
 assignment_at TEXT NOT NULL,
 service_date TEXT NOT NULL,
 mileage INTEGER NOT NULL CHECK(mileage>=0),
 completed_by INTEGER NOT NULL,
 recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS tuneup_completion_schedule ON tuneup_service_completions(equipment_id,rule_id,recorded_at);
CREATE TABLE IF NOT EXISTS tuneup_completion_intents (
 repair_id INTEGER PRIMARY KEY REFERENCES repairs(id),
 equipment_id INTEGER NOT NULL,
 rule_id INTEGER NOT NULL,
 assignment_at TEXT NOT NULL,
 service_date TEXT NOT NULL,
 mileage INTEGER NOT NULL CHECK(mileage>=0),
 completed_by INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS tuneup_record_completed_service
AFTER UPDATE OF status ON repairs
WHEN NEW.status='Completed' AND OLD.status<>'Completed' AND NEW.source='tuneup'
BEGIN
 INSERT INTO tuneup_service_completions(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by)
 SELECT i.repair_id,i.equipment_id,i.rule_id,i.assignment_at,i.service_date,i.mileage,i.completed_by
 FROM tuneup_completion_intents i
 JOIN tuneup_repair_cycles c ON c.repair_id=i.repair_id AND c.equipment_id=i.equipment_id AND c.rule_id=i.rule_id
 JOIN tuneup_component_rules r ON r.id=c.rule_id
 JOIN equipment_tuneup_components a ON a.equipment_id=c.equipment_id AND a.group_id=r.group_id AND a.assigned_at=i.assignment_at
 WHERE i.repair_id=NEW.id AND i.equipment_id=NEW.equipment_id
 ON CONFLICT(repair_id) DO NOTHING;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM tuneup_service_completions WHERE repair_id=NEW.id) THEN RAISE(ABORT,'Tune-up completion requires verified service date and mileage') END;
 DELETE FROM tuneup_completion_intents WHERE repair_id=NEW.id;
END;
