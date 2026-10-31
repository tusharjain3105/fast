CREATE TABLE IF NOT EXISTS bookings (
  pnr TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  train TEXT NOT NULL,
  run_date TEXT NOT NULL,
  journey_date TEXT NOT NULL,
  from_code TEXT NOT NULL,
  to_code TEXT NOT NULL,
  from_seq INTEGER NOT NULL,
  to_seq INTEGER NOT NULL,
  cls TEXT NOT NULL,
  quota TEXT NOT NULL,
  fare_paise INTEGER NOT NULL,
  status TEXT NOT NULL,
  payment_intent TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_user ON bookings (user_id, created_at);

CREATE TABLE IF NOT EXISTS passengers (
  pnr TEXT NOT NULL,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  age INTEGER NOT NULL,
  gender TEXT NOT NULL,
  berth_pref TEXT NOT NULL,
  booking_status TEXT NOT NULL,
  current_status TEXT NOT NULL,
  PRIMARY KEY (pnr, seq)
);

-- The simulated payment gateway's own records: stands in for a provider's database.
CREATE TABLE IF NOT EXISTS sim_intents (
  intent TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
