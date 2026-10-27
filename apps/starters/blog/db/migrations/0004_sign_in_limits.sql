-- Limits per email address that a new run or a cleared cookie cannot reset: wrong passwords
-- and codes ("failure"), and sign-in codes sent ("code"), counted over the last 15 minutes.
CREATE TABLE IF NOT EXISTS sign_in_events (
  email TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sign_in_events_lookup ON sign_in_events (email, kind, at);
