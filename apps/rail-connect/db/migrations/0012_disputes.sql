CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  pnr TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  zone TEXT,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  resolution TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS disputes_user ON disputes (user_id, created_at);
CREATE INDEX IF NOT EXISTS disputes_zone ON disputes (zone, status);

CREATE TABLE IF NOT EXISTS dispute_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispute_id TEXT NOT NULL,
  author_id INTEGER,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dispute_messages_dispute ON dispute_messages (dispute_id, id);
