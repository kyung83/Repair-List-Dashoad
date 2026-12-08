ALTER TABLE unmatched_part_requests ADD COLUMN order_method TEXT;
ALTER TABLE unmatched_part_requests ADD COLUMN dealer_name TEXT NOT NULL DEFAULT '';
ALTER TABLE unmatched_part_requests ADD COLUMN dealer_part_number TEXT NOT NULL DEFAULT '';
ALTER TABLE unmatched_part_requests ADD COLUMN order_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE unmatched_part_requests ADD COLUMN expected_arrival TEXT NOT NULL DEFAULT '';
ALTER TABLE unmatched_part_requests ADD COLUMN ordered_by_user_id INTEGER REFERENCES app_users(id);
ALTER TABLE unmatched_part_requests ADD COLUMN ordered_at TEXT;
ALTER TABLE unmatched_part_requests ADD COLUMN matched_part_id INTEGER REFERENCES parts(id);
ALTER TABLE unmatched_part_requests ADD COLUMN close_reason TEXT NOT NULL DEFAULT '';

CREATE TABLE part_return_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repair_id INTEGER NOT NULL REFERENCES repairs(id),
  part_id INTEGER NOT NULL REFERENCES parts(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  quantity REAL NOT NULL CHECK(quantity > 0),
  reported_by_user_id INTEGER NOT NULL REFERENCES app_users(id),
  reason TEXT NOT NULL DEFAULT '',
  operation_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','returned','credited')),
  return_reference TEXT NOT NULL DEFAULT '',
  reported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_part_return_requests_status ON part_return_requests(status,reported_at);
