import { join } from "node:path";

import { followHashtag, followUser } from "../domain/follows";
import { react } from "../domain/reactions";
import { createRiff } from "../domain/riffs";
import { findUserByHandle, signUp } from "../domain/users";
import { openDatabase } from "./migrate";

/**
 * Seed data for local development.
 *
 * Idempotent: re-running tops the database up rather than failing on a UNIQUE
 * violation, so `bun run db:seed` is safe to repeat while iterating.
 */

const PEOPLE = [
  { handle: "ada", displayName: "Ada Okonkwo", role: "admin" },
  { handle: "kavi", displayName: "Kavi Raman", role: "moderator" },
  { handle: "juno", displayName: "Juno Meyer", role: "member" },
  { handle: "tomas", displayName: "Tomás Ferreira", role: "member" },
  { handle: "wren", displayName: "Wren Adeyemi", role: "member" },
];

const RIFFS: { author: string; body: string; hoursAgo: number }[] = [
  {
    author: "ada",
    body: "Spent the morning reading the #sqlite source instead of the docs. Every surprising behaviour turned out to be documented in a comment nobody links to.",
    hoursAgo: 30,
  },
  {
    author: "kavi",
    body: "Hot take: most #caching bugs are actually invalidation-naming bugs. If you cannot say out loud which writes retire a key, the TTL is doing the thinking for you.",
    hoursAgo: 26,
  },
  {
    author: "juno",
    body: "Rewrote our ranking in an afternoon. The hard part was not the maths, it was deciding what counts as engagement. #ranking #product",
    hoursAgo: 20,
  },
  {
    author: "tomas",
    body: "Reminder that #rust's borrow checker is a design tool. Half the time it rejects my code, the design was wrong and I had not noticed yet.",
    hoursAgo: 14,
  },
  {
    author: "wren",
    body: "Six years in and I still write the test first only when I am scared. Working on making that the default rather than the panic response. #testing",
    hoursAgo: 9,
  },
  {
    author: "ada",
    body: "The nice thing about #sse over websockets for one-way traffic: it reconnects on its own and survives every proxy I have met.",
    hoursAgo: 5,
  },
  {
    author: "juno",
    body: "Shipping something small today. #shipping",
    hoursAgo: 2,
  },
  {
    author: "wren",
    body: "Anyone else find that the #ranking of a feed matters less than what it does to the people writing for it?",
    hoursAgo: 0.6,
  },
  {
    author: "tomas",
    body: "Good morning to everyone except my flaky integration test. #testing",
    hoursAgo: 0.2,
  },
];

const database = openDatabase(process.env.DATABASE_URL ?? join(import.meta.dir, "app.db"));

// `--reset` empties the tables rather than deleting the file. Unlinking a
// database a running dev server still has open leaves that server writing to a
// deleted inode, which surfaces as "disk I/O error" on every later request and
// looks nothing like the cause.
if (process.argv.includes("--reset")) {
  database.transaction(() => {
    for (const table of [
      "hashtag_follows",
      "follows",
      "reactions",
      "riff_hashtags",
      "hashtags",
      "riffs",
      "users",
    ]) {
      database.run(`DELETE FROM ${table}`);
    }
    // AUTOINCREMENT keeps its high-water mark in sqlite_sequence, so ids would
    // otherwise keep climbing across resets and break tests that assert on them.
    database.run("DELETE FROM sqlite_sequence");
  })();
}

for (const person of PEOPLE) {
  if (findUserByHandle(database, person.handle) !== null) continue;
  await signUp(database, {
    handle: person.handle,
    email: `${person.handle}@riffline.test`,
    displayName: person.displayName,
    password: "riffline-demo-password",
  });
  // signUp decides the role (first account is admin); the seed overrides it so
  // the demo has one of each without depending on insertion order.
  database.run("UPDATE users SET role = ? WHERE lower(handle) = ?", [person.role, person.handle]);
}

const idFor = (handle: string): number => findUserByHandle(database, handle)!.id;

// Existing bodies, so re-running does not duplicate the timeline.
const existing = new Set(
  (database.query("SELECT body FROM riffs").all() as { body: string }[]).map((r) => r.body),
);

const posted: { id: number; author: string }[] = [];
for (const riff of RIFFS) {
  if (existing.has(riff.body)) continue;
  const created = createRiff(database, { authorId: idFor(riff.author), body: riff.body });
  // createRiff stamps "now"; the seed backdates so the ranking has a spread of
  // ages to work with rather than nine riffs posted in the same second.
  database.run("UPDATE riffs SET created_at = ? WHERE id = ?", [
    new Date(Date.now() - riff.hoursAgo * 3_600_000).toISOString(),
    created.id,
  ]);
  posted.push({ id: created.id, author: riff.author });
}

if (posted.length > 0) {
  const first = posted[0]!;
  const reply = createRiff(database, {
    authorId: idFor("kavi"),
    body: "Those comments are the real documentation. Someone should extract them. #sqlite",
    parentId: first.id,
  });
  createRiff(database, {
    authorId: idFor("wren"),
    body: "This is the exact thing I was trying to say last week, said better.",
    quotedId: first.id,
  });
  void reply;

  // A spread of reactions, skipping each riff's own author so the ranking
  // counts are not inflated by self-likes.
  const kinds = ["like", "like", "like", "meh", "dislike"];
  for (const [index, riff] of posted.entries()) {
    for (const [offset, person] of PEOPLE.entries()) {
      if (person.handle === riff.author) continue;
      if ((index + offset) % 3 === 0) continue;
      react(database, {
        riffId: riff.id,
        userId: idFor(person.handle),
        kind: kinds[(index + offset) % kinds.length]!,
      });
    }
  }
}

for (const [follower, followee] of [
  ["ada", "kavi"],
  ["ada", "juno"],
  ["kavi", "ada"],
  ["juno", "wren"],
  ["wren", "ada"],
  ["tomas", "ada"],
  ["tomas", "juno"],
] as const) {
  followUser(database, idFor(follower), idFor(followee));
}

for (const [handle, tag] of [
  ["ada", "rust"],
  ["ada", "testing"],
  ["kavi", "sqlite"],
  ["juno", "caching"],
  ["tomas", "ranking"],
] as const) {
  followHashtag(database, idFor(handle), tag);
}

const counts = database
  .query(
    `SELECT
       (SELECT COUNT(*) FROM users) AS users,
       (SELECT COUNT(*) FROM riffs) AS riffs,
       (SELECT COUNT(*) FROM reactions) AS reactions,
       (SELECT COUNT(*) FROM follows) AS follows,
       (SELECT COUNT(*) FROM hashtags) AS hashtags`,
  )
  .get() as Record<string, number>;

console.log("riffline seeded:", counts);
console.log("sign in as any of:", PEOPLE.map((p) => p.handle).join(", "));
console.log("password: riffline-demo-password");
database.close();
