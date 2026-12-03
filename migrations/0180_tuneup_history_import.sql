CREATE TABLE IF NOT EXISTS tuneup_import_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source_key TEXT NOT NULL UNIQUE,
 source_unit TEXT NOT NULL,
 equipment_id INTEGER REFERENCES equipment(id),
 source_row INTEGER NOT NULL,
 item_name TEXT NOT NULL,
 service_date TEXT,
 mileage INTEGER CHECK(mileage IS NULL OR mileage >= 0),
 details_json TEXT NOT NULL DEFAULT '{}',
 raw_json TEXT NOT NULL,
 review_status TEXT NOT NULL CHECK(review_status IN ('matched','review','not_applicable')),
 review_reason TEXT NOT NULL DEFAULT '',
 imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tuneup_import_equipment ON tuneup_import_history(equipment_id,item_name);
