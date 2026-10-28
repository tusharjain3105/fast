DROP TABLE IF EXISTS devices;
ALTER TABLE users DROP COLUMN sessionsValidAfter;
ALTER TABLE users DROP COLUMN lockedAt;
ALTER TABLE users DROP COLUMN prefersCode;
