-- Admin-adjustable GPS/yard and off-yard city/customer-zone lookup frequency.
-- Default remains 120 minutes. Ordinary fleet/DVIR/tuneup jobs stay on their
-- separate existing two-hour schedule, regardless of this preference.
INSERT OR IGNORE INTO app_settings(key,value,updated_at)
VALUES('geotab_gps_refresh_minutes','120',CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS geotab_refresh_preference_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  previous_minutes INTEGER NOT NULL,
  new_minutes INTEGER NOT NULL,
  changed_by_user_id INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_geotab_refresh_preference_history_changed
ON geotab_refresh_preference_history(changed_at DESC,id DESC);
