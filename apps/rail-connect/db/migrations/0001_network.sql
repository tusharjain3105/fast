CREATE TABLE IF NOT EXISTS stations (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state TEXT,
  zone TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  train_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS stations_name ON stations (name);

CREATE TABLE IF NOT EXISTS trains (
  number TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  zone TEXT,
  from_code TEXT NOT NULL,
  to_code TEXT NOT NULL,
  distance_km INTEGER NOT NULL,
  runs_on INTEGER NOT NULL DEFAULT 127,
  class_flags TEXT NOT NULL,
  return_train TEXT
);

CREATE TABLE IF NOT EXISTS train_stops (
  train TEXT NOT NULL,
  seq INTEGER NOT NULL,
  station TEXT NOT NULL,
  arr_min INTEGER,
  dep_min INTEGER,
  day_offset INTEGER NOT NULL,
  dep_day_offset INTEGER NOT NULL,
  distance_km INTEGER NOT NULL,
  PRIMARY KEY (train, seq)
);
CREATE INDEX IF NOT EXISTS train_stops_station ON train_stops (station, train);

CREATE TABLE IF NOT EXISTS station_neighbours (
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  km REAL NOT NULL,
  PRIMARY KEY (a, b)
);
