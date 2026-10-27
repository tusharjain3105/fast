-- Limits per email address that a new run or a cleared cookie cannot reset: wrong passwords
-- and codes ("failure"), and sign-in codes sent ("code"), counted over the last 15 minutes.
CREATE TABLE IF NOT EXISTS sign_in_events (
  email TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  -- 1 while the password or code it claims is being checked
  pending INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sign_in_events_lookup ON sign_in_events (email, kind, at);
-- Expired rows of every address are pruned by time.
CREATE INDEX IF NOT EXISTS sign_in_events_at ON sign_in_events (at);
