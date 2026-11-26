-- The checks and foreign keys db/index.ts declares: articles.status is 'draft' or 'published',
-- users.prefersCode is 0 or 1, and comments and devices point at rows that exist. SQLite adds
-- neither to an existing table, so each table is rebuilt: create, copy, drop, rename.
-- sqlite_sequence is carried over first, so a deleted id is never handed out again.

CREATE TABLE users_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  prefersCode INTEGER NOT NULL DEFAULT 0 CHECK (prefersCode IN (0, 1)),
  lockedAt TEXT,
  sessionsValidAfter INTEGER NOT NULL DEFAULT 0
);
INSERT INTO sqlite_sequence (name, seq) SELECT 'users_new', seq FROM sqlite_sequence WHERE name = 'users';
INSERT INTO users_new (id, email, passwordHash, createdAt, prefersCode, lockedAt, sessionsValidAfter)
  SELECT id, email, passwordHash, createdAt, prefersCode, lockedAt, sessionsValidAfter FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

CREATE TABLE devices_new (
  userId INTEGER NOT NULL,
  deviceHash TEXT NOT NULL,
  label TEXT,
  createdAt TEXT NOT NULL,
  lastSeenAt TEXT NOT NULL,
  PRIMARY KEY (userId, deviceHash),
  FOREIGN KEY (userId) REFERENCES users (id)
);
INSERT INTO devices_new (userId, deviceHash, label, createdAt, lastSeenAt)
  SELECT userId, deviceHash, label, createdAt, lastSeenAt FROM devices;
DROP TABLE devices;
ALTER TABLE devices_new RENAME TO devices;

CREATE TABLE articles_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published')),
  author TEXT NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
INSERT INTO sqlite_sequence (name, seq) SELECT 'articles_new', seq FROM sqlite_sequence WHERE name = 'articles';
INSERT INTO articles_new (id, slug, title, body, status, author, likes, createdAt)
  SELECT id, slug, title, body, status, author, likes, createdAt FROM articles;
DROP TABLE articles;
ALTER TABLE articles_new RENAME TO articles;

CREATE TABLE comments_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  articleId INTEGER NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  FOREIGN KEY (articleId) REFERENCES articles (id)
);
INSERT INTO sqlite_sequence (name, seq) SELECT 'comments_new', seq FROM sqlite_sequence WHERE name = 'comments';
INSERT INTO comments_new (id, articleId, author, body, createdAt)
  SELECT id, articleId, author, body, createdAt FROM comments;
DROP TABLE comments;
ALTER TABLE comments_new RENAME TO comments;
