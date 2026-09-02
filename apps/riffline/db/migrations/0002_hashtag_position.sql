-- Hashtags render in the order they appear in the riff.
--
-- The link table had no ordering of its own, so reads fell back to the
-- hashtags table's id: the order tags were first coined anywhere on the site.
-- A riff mentioning a brand-new tag first would list it last.

ALTER TABLE riff_hashtags ADD COLUMN position INTEGER NOT NULL DEFAULT 0;

-- Existing rows keep their current (arbitrary) order rather than being
-- backfilled: recovering appearance order would mean re-parsing every body,
-- and the ordering was never correct for them anyway.
