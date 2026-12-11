-- Auditable Gmail sender account switches. No OAuth tokens, passwords or client secrets stored here.
-- Current Gmail token still lives only in gmail_runtime_credentials.
CREATE TABLE IF NOT EXISTS gmail_sender_change_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  previous_email TEXT NOT NULL DEFAULT '',
  new_email TEXT NOT NULL,
  changed_by_user_id INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_gmail_sender_change_history_created
ON gmail_sender_change_history(changed_at DESC,id DESC);
