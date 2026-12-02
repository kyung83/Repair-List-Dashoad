CREATE TABLE IF NOT EXISTS tuneup_component_groups (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 kind TEXT NOT NULL CHECK(kind IN ('engine','transmission','air_dryer','heater','general')),
 name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name))>0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 UNIQUE(kind,name)
);
CREATE TABLE IF NOT EXISTS equipment_tuneup_components (
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 kind TEXT NOT NULL CHECK(kind IN ('engine','transmission','air_dryer','heater','general')),
 group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(equipment_id,kind)
);
CREATE TABLE IF NOT EXISTS tuneup_component_rules (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 item_name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(item_name))>0),
 mileage_interval INTEGER CHECK(mileage_interval>0),
 time_interval_days INTEGER CHECK(time_interval_days>0),
 warning_miles INTEGER NOT NULL DEFAULT 0 CHECK(warning_miles>=0),
 warning_days INTEGER NOT NULL DEFAULT 0 CHECK(warning_days>=0),
 UNIQUE(group_id,item_name),
 CHECK(mileage_interval IS NOT NULL OR time_interval_days IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS tuneup_component_assignment_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 equipment_id INTEGER NOT NULL REFERENCES equipment(id),
 kind TEXT NOT NULL,
 old_group_id INTEGER REFERENCES tuneup_component_groups(id),
 new_group_id INTEGER NOT NULL REFERENCES tuneup_component_groups(id),
 changed_by INTEGER NOT NULL,
 changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
