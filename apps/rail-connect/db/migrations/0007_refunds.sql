CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  pnr TEXT NOT NULL,
  intent TEXT,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  decided_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS refunds_pnr ON refunds (pnr);
