CREATE TABLE IF NOT EXISTS tuneup_repair_cycles (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 rule_id INTEGER NOT NULL REFERENCES tuneup_component_rules(id),
 baseline_key TEXT NOT NULL,
 repair_id INTEGER REFERENCES repairs(id),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(equipment_id,rule_id,baseline_key),
 UNIQUE(repair_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tuneup_repair_source_unique ON repairs(maintenance_source_id) WHERE source='tuneup' AND maintenance_source_id IS NOT NULL;
