CREATE TABLE IF NOT EXISTS tuneup_automation_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 updated_by INTEGER,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO tuneup_automation_settings(id,enabled) VALUES(1,0);
CREATE TABLE IF NOT EXISTS tuneup_automation_approvals (
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 rule_id INTEGER NOT NULL REFERENCES tuneup_component_rules(id),
 signature TEXT NOT NULL,
 approved_by INTEGER NOT NULL,
 approved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(equipment_id,rule_id)
);
CREATE TABLE IF NOT EXISTS tuneup_automation_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 action TEXT NOT NULL,
 equipment_id INTEGER,
 rule_id INTEGER,
 details TEXT NOT NULL,
 user_id INTEGER,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
