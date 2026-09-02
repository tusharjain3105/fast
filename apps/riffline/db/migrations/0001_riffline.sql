-- Riffline core schema.
--
-- A riff is the unit of content. Replies and quotes are riffs too, related back
-- through parent_id and quoted_id, so one table carries the whole conversation
-- graph and one set of ranking, moderation and reaction rules applies to all of
-- it. A riff may be both at once: quoting someone inside a reply thread.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  handle        TEXT    NOT NULL,
  email         TEXT    NOT NULL,
  display_name  TEXT    NOT NULL,
  bio           TEXT    NOT NULL DEFAULT '',
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'member'
                  CHECK (role IN ('member', 'moderator', 'admin')),
  -- A ban is a timestamp, not a role change, so the account keeps its role and
  -- gets its permissions back intact on unban.
  banned_at     TEXT,
  created_at    TEXT    NOT NULL
);

-- Handles and emails are compared case-insensitively: signing up as "Ada" when
-- "ada" exists must collide, and a unique index on the raw column would not.
CREATE UNIQUE INDEX IF NOT EXISTS users_handle_ci ON users (lower(handle));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_ci  ON users (lower(email));

CREATE TABLE IF NOT EXISTS riffs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id  INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body       TEXT    NOT NULL,
  -- Set when this riff is a reply to another.
  parent_id  INTEGER REFERENCES riffs (id) ON DELETE CASCADE,
  -- Set when this riff quotes another. Quoting is not cascade-deleted: a quote
  -- is its own commentary and survives the original being removed.
  quoted_id  INTEGER REFERENCES riffs (id) ON DELETE SET NULL,
  created_at TEXT    NOT NULL,
  edited_at  TEXT,
  -- Soft delete: replies and quotes still reference this row.
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS riffs_timeline   ON riffs (created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS riffs_by_author  ON riffs (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS riffs_by_parent  ON riffs (parent_id, created_at) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS riffs_by_quoted  ON riffs (quoted_id) WHERE quoted_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hashtags (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Already normalised to lowercase by domain/hashtags.ts before it gets here.
  tag        TEXT    NOT NULL UNIQUE,
  created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS riff_hashtags (
  riff_id    INTEGER NOT NULL REFERENCES riffs (id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags (id) ON DELETE CASCADE,
  PRIMARY KEY (riff_id, hashtag_id)
);

CREATE INDEX IF NOT EXISTS riff_hashtags_by_tag ON riff_hashtags (hashtag_id, riff_id DESC);

-- Reaction kinds live in a table so adding one is an insert, not a migration.
-- `weight` is the product's copy of the ranking weight; domain/ranking.ts holds
-- the authoritative value, and a startup check reconciles the two.
CREATE TABLE IF NOT EXISTS reaction_kinds (
  kind       TEXT    PRIMARY KEY,
  label      TEXT    NOT NULL,
  emoji      TEXT    NOT NULL,
  weight     REAL    NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS reactions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  riff_id    INTEGER NOT NULL REFERENCES riffs (id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL REFERENCES reaction_kinds (kind),
  -- First time this person reacted to this riff. Switching kind leaves it
  -- alone, so toggling a reaction cannot re-float an old riff.
  created_at TEXT    NOT NULL
);

-- One reaction per person per riff. Changing your mind replaces the kind.
CREATE UNIQUE INDEX IF NOT EXISTS reactions_one_per_user ON reactions (riff_id, user_id);
CREATE INDEX IF NOT EXISTS reactions_by_user ON reactions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  followee_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  PRIMARY KEY (follower_id, followee_id),
  -- Following yourself would double-count your own riffs in your own feed.
  CHECK (follower_id <> followee_id)
);

CREATE INDEX IF NOT EXISTS follows_by_followee ON follows (followee_id);

CREATE TABLE IF NOT EXISTS hashtag_follows (
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  hashtag_id INTEGER NOT NULL REFERENCES hashtags (id) ON DELETE CASCADE,
  created_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, hashtag_id)
);

CREATE INDEX IF NOT EXISTS hashtag_follows_by_tag ON hashtag_follows (hashtag_id);

INSERT OR IGNORE INTO reaction_kinds (kind, label, emoji, weight, sort_order, active) VALUES
  ('like',    'Like',    '👍', 1.0,  1, 1),
  ('meh',     'Meh',     '😐', 0.15, 2, 1),
  ('dislike', 'Dislike', '👎', -1.6, 3, 1);
