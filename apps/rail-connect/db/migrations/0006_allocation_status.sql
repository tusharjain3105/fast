-- The status each holder was last shown ("CNF/B1/23/LB", "RAC 4/B1/7", "WL 12"), so a
-- promotion can report what changed.
ALTER TABLE allocations ADD COLUMN status TEXT NOT NULL DEFAULT '';
