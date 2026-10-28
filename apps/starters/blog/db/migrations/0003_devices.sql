-- Sign-in as a flow (flows/login.flow.ts): the devices each account signed in from, a
-- per-account preference for emailed codes, and what "No, secure my account" sets.
ALTER TABLE users ADD COLUMN prefersCode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN lockedAt TEXT;
ALTER TABLE users ADD COLUMN sessionsValidAfter INTEGER NOT NULL DEFAULT 0;

-- deviceHash is the SHA-256 of the device id in the browser's blog-device cookie.
CREATE TABLE IF NOT EXISTS devices (
  userId INTEGER NOT NULL,
  deviceHash TEXT NOT NULL,
  label TEXT,
  createdAt TEXT NOT NULL,
  lastSeenAt TEXT NOT NULL,
  PRIMARY KEY (userId, deviceHash)
);
