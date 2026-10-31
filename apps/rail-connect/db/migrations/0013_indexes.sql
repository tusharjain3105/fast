-- From M7's EXPLAIN QUERY PLAN pass: each replaces a full scan on a path that grows with use.
CREATE INDEX IF NOT EXISTS bookings_created ON bookings (created_at);
CREATE INDEX IF NOT EXISTS bookings_status ON bookings (status);
CREATE INDEX IF NOT EXISTS passengers_status ON passengers (current_status);
CREATE INDEX IF NOT EXISTS runs_date ON runs (date, departs_at);
CREATE INDEX IF NOT EXISTS runs_charting ON runs (status, charts_at);
CREATE INDEX IF NOT EXISTS refunds_status ON refunds (status);
