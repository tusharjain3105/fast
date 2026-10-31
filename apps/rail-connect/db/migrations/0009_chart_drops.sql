-- Passengers a chart dropped, waiting to be told to their booking runs. Written in the
-- charting transaction, so a failed hand-off is retried on the next tick, never lost.
CREATE TABLE IF NOT EXISTS chart_drops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run INTEGER NOT NULL,
  pnr TEXT NOT NULL,
  passengers TEXT NOT NULL
);
