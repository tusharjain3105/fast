-- One row per train per departure date, created on first booking.
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  train TEXT NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  segments INTEGER NOT NULL,
  departs_at INTEGER NOT NULL,
  charts_at INTEGER NOT NULL,
  UNIQUE (train, date)
);

-- Each sellable place: a berth or seat (half 0), or one half of an RAC side lower (1 or 2).
-- occupied: one bit per segment of the run.
CREATE TABLE IF NOT EXISTS berths (
  run INTEGER NOT NULL,
  coach TEXT NOT NULL,
  berth_no INTEGER NOT NULL,
  half INTEGER NOT NULL DEFAULT 0,
  cls TEXT NOT NULL,
  berth_type TEXT NOT NULL,
  quota TEXT NOT NULL,
  occupied BLOB NOT NULL,
  PRIMARY KEY (run, coach, berth_no, half)
);
CREATE INDEX IF NOT EXISTS berths_class ON berths (run, cls, quota);

-- What each holder (a booking's passenger) was given: a place, an RAC half, or a waitlist slot.
CREATE TABLE IF NOT EXISTS allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run INTEGER NOT NULL,
  holder TEXT NOT NULL,
  kind TEXT NOT NULL,
  cls TEXT NOT NULL,
  quota TEXT NOT NULL,
  coach TEXT,
  berth_no INTEGER,
  half INTEGER,
  from_seq INTEGER NOT NULL,
  to_seq INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS allocations_holder ON allocations (run, holder);
CREATE INDEX IF NOT EXISTS allocations_queue ON allocations (run, cls, quota, kind);
