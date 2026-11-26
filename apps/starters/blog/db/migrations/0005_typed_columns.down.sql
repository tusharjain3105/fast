-- Back to the tables 0001 to 0004 made: the same columns, no checks and no foreign keys.

CREATE TABLE comments_old (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  articleId INTEGER NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
INSERT INTO sqlite_sequence (name, seq) SELECT 'comments_old', seq FROM sqlite_sequence WHERE name = 'comments';
INSERT INTO comments_old (id, articleId, author, body, createdAt)
  SELECT id, articleId, author, body, createdAt FROM comments;
DROP TABLE comments;
ALTER TABLE comments_old RENAME TO comments;

CREATE TABLE articles_old (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  author TEXT NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
INSERT INTO sqlite_sequence (name, seq) SELECT 'articles_old', seq FROM sqlite_sequence WHERE name = 'articles';
INSERT INTO articles_old (id, slug, title, body, status, author, likes, createdAt)
  SELECT id, slug, title, body, status, author, likes, createdAt FROM articles;
DROP TABLE articles;
ALTER TABLE articles_old RENAME TO articles;

CREATE TABLE devices_old (
  userId INTEGER NOT NULL,
  deviceHash TEXT NOT NULL,
  label TEXT,
  createdAt TEXT NOT NULL,
  lastSeenAt TEXT NOT NULL,
  PRIMARY KEY (userId, deviceHash)
);
INSERT INTO devices_old (userId, deviceHash, label, createdAt, lastSeenAt)
  SELECT userId, deviceHash, label, createdAt, lastSeenAt FROM devices;
DROP TABLE devices;
ALTER TABLE devices_old RENAME TO devices;

CREATE TABLE users_old (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  prefersCode INTEGER NOT NULL DEFAULT 0,
  lockedAt TEXT,
  sessionsValidAfter INTEGER NOT NULL DEFAULT 0
);
INSERT INTO sqlite_sequence (name, seq) SELECT 'users_old', seq FROM sqlite_sequence WHERE name = 'users';
INSERT INTO users_old (id, email, passwordHash, createdAt, prefersCode, lockedAt, sessionsValidAfter)
  SELECT id, email, passwordHash, createdAt, prefersCode, lockedAt, sessionsValidAfter FROM users;
DROP TABLE users;
ALTER TABLE users_old RENAME TO users;
