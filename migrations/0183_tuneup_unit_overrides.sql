CREATE TABLE IF NOT EXISTS tuneup_unit_overrides (
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 rule_id INTEGER NOT NULL REFERENCES tuneup_component_rules(id),
 assignment_at TEXT NOT NULL,
 mileage_interval INTEGER CHECK(mileage_interval>0),
 time_interval_days INTEGER CHECK(time_interval_days>0),
 warning_miles INTEGER NOT NULL DEFAULT 0 CHECK(warning_miles>=0),
 warning_days INTEGER NOT NULL DEFAULT 0 CHECK(warning_days>=0),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0),
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(equipment_id,rule_id,assignment_at),
 CHECK(mileage_interval IS NOT NULL OR time_interval_days IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS tuneup_override_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 equipment_id INTEGER NOT NULL,
 rule_id INTEGER NOT NULL,
 assignment_at TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('save','reset')),
 details TEXT NOT NULL,
 user_id INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
