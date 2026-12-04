import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { column, createDb, sql, table, type TableDef } from "../../core/src/db";
import {
  applySchema,
  CLIError,
  compareMigrations,
  dbMigrate,
  dbNew,
  dbPush,
  dbRollback,
  dbSeed,
  ensureMigrationsTable,
  getAppliedMigrations,
} from "../src/db";

// Each test gets its own temp directory so there are no cross-test side effects.
let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "fast-db-test-"));
  mkdirSync(join(tmpDir, "db"), { recursive: true });
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 1: db:push — schema apply with production guard
// ---------------------------------------------------------------------------
describe("db:push: production guard", () => {
  it("throws CLIError when NODE_ENV is 'production'", async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(dbPush({ projectRoot: tmpDir })).rejects.toThrow(CLIError);
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it("error message mentions production and migrate", async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const err = await dbPush({ projectRoot: tmpDir }).catch((e) => e as CLIError);
      expect(err).toBeInstanceOf(CLIError);
      if (err instanceof CLIError) {
        expect(err.message).toMatch(/production/i);
        expect(err.message).toMatch(/migrate/i);
      }
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it("exits with code 1 on production guard", async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const err = await dbPush({ projectRoot: tmpDir }).catch((e) => e as CLIError);
      if (err instanceof CLIError) {
        expect(err.exitCode).toBe(1);
      } else {
        throw new Error("Expected CLIError");
      }
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});

describe("db:push: schema application", () => {
  it("creates a new table from schema definition", async () => {
    const dbPath = join(tmpDir, "test.db");
    const dbInstance = createDb({
      url: dbPath,
      schema: {
        users: table("users", {
          id: column.integer().primaryKey().autoIncrement(),
          name: column.text().notNull(),
        }),
      },
    });

    await dbPush({ projectRoot: tmpDir, dbInstance });

    const tables = dbInstance._db
      .query("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    expect(tables.find((t) => t.name === "users")).toBeDefined();
  });

  it("creates all columns with correct SQL types", async () => {
    const dbPath = join(tmpDir, "test.db");
    const dbInstance = createDb({
      url: dbPath,
      schema: {
        posts: table("posts", {
          id: column.integer().primaryKey(),
          title: column.text().notNull(),
          score: column.real(),
        }),
      },
    });

    await dbPush({ projectRoot: tmpDir, dbInstance });

    const cols = dbInstance._db.query("PRAGMA table_info(posts)").all() as {
      name: string;
      type: string;
      notnull: number;
    }[];
    const colMap = Object.fromEntries(cols.map((c) => [c.name, c]));

    expect(colMap.id).toBeDefined();
    expect(colMap.title.type).toBe("TEXT");
    expect(colMap.title.notnull).toBe(1);
    expect(colMap.score.type).toBe("REAL");
  });

  it("adds new columns to an existing table without recreating it", async () => {
    const dbPath = join(tmpDir, "test.db");
    const db = new Database(dbPath);
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY)");

    const dbInstance = createDb({
      url: dbPath,
      schema: {
        users: table("users", {
          id: column.integer().primaryKey(),
          email: column.text(),
        }),
      },
    });

    // Reuse same db connection from the dbInstance
    if (!dbInstance._config.schema) throw new Error("Schema is missing");
    applySchema(dbInstance._db, dbInstance._config.schema);

    const cols = dbInstance._db.query("PRAGMA table_info(users)").all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain("email");
  });

  it("default(): the column gets a DEFAULT, so an insert may leave it out", async () => {
    const dbInstance = createDb({
      url: join(tmpDir, "test.db"),
      schema: {
        events: table("events", {
          id: column.integer().primaryKey(),
          pending: column.integer().notNull().default(0),
          kind: column.text().notNull().default("it's"),
          note: column.text().default(null),
        }),
      },
    });

    await dbPush({ projectRoot: tmpDir, dbInstance });

    dbInstance._db.run("INSERT INTO events (id) VALUES (1)");
    expect(dbInstance._db.query("SELECT pending, kind, note FROM events").get()).toEqual({
      pending: 0,
      kind: "it's",
      note: null,
    });
  });

  it("throws CLIError when db/index.ts is missing", async () => {
    await expect(dbPush({ projectRoot: tmpDir })).rejects.toThrow(CLIError);
  });
});

// ---------------------------------------------------------------------------
// PRD-162 task 1: new column types and constraints through db:push
// ---------------------------------------------------------------------------
function shapeSchema(): Record<string, TableDef> {
  const users = table("users", {
    id: column.uuid().primaryKey(),
    email: column.text().notNull().unique(),
    role: column.enum(["reader", "author", "admin"]).notNull().default("reader"),
    suspended: column.boolean().notNull().default(false),
    createdAt: column.timestamp().notNull().defaultNow(),
  });
  const posts = table("posts", {
    id: column.uuid().primaryKey(),
    authorId: column.uuid().notNull().references(users.id, { onDelete: "cascade" }),
    title: column.text().notNull(),
    meta: column.json<{ tags: string[] }>(),
    status: column.enum(["draft", "published"]).notNull().default("draft"),
    publishedAt: column.timestamp(),
    updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow(),
  });
  return { users, posts };
}

describe("db:push: new column types and constraints", () => {
  it("a new table gets its defaults, CHECKs and foreign keys, and SQLite enforces them", async () => {
    const dbInstance = createDb({ url: join(tmpDir, "app.db"), schema: shapeSchema() });
    await dbPush({ projectRoot: tmpDir, dbInstance });
    const db = dbInstance._db;

    expect(db.query("PRAGMA foreign_key_list(posts)").all()).toMatchObject([
      { table: "users", from: "authorId", to: "id", on_delete: "CASCADE", on_update: "NO ACTION" },
    ]);

    db.run("INSERT INTO users (email) VALUES ('a@example.com')");
    const user = db.query("SELECT * FROM users").get() as Record<string, string | number>;
    expect(user.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(user.role).toBe("reader");
    expect(user.suspended).toBe(0);
    expect(user.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    expect(() =>
      db.run("INSERT INTO users (email, role) VALUES ('b@example.com', 'owner')"),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.run("INSERT INTO users (email, suspended) VALUES ('c@example.com', 2)"),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.run("INSERT INTO posts (authorId, title) VALUES ('no-such-user', 'Hello')"),
    ).toThrow(/FOREIGN KEY constraint failed/);
    expect(() =>
      db.run("INSERT INTO posts (authorId, title, meta) VALUES (?, 'Hello', '{oops')", [user.id]),
    ).toThrow(/CHECK constraint failed/);

    db.run("INSERT INTO posts (authorId, title) VALUES (?, 'Hello')", [user.id]);
    expect(db.query("SELECT status FROM posts").get()).toEqual({ status: "draft" });
    db.run("DELETE FROM users");
    expect(db.query("SELECT count(*) AS n FROM posts").get()).toEqual({ n: 0 });
  });

  it("pushing the same schema again changes nothing and refuses nothing", async () => {
    const dbInstance = createDb({ url: join(tmpDir, "app.db"), schema: shapeSchema() });
    await dbPush({ projectRoot: tmpDir, dbInstance });
    const before = dbInstance._db.query("SELECT sql FROM sqlite_master ORDER BY name").all();
    await dbPush({ projectRoot: tmpDir, dbInstance });
    expect(dbInstance._db.query("SELECT sql FROM sqlite_master ORDER BY name").all()).toEqual(
      before,
    );
  });

  it("a new column on an existing table gets its type, default and CHECK", async () => {
    const dbPath = join(tmpDir, "app.db");
    const seed = new Database(dbPath);
    seed.exec('CREATE TABLE "todos" ("id" INTEGER PRIMARY KEY)');
    seed.run("INSERT INTO todos (id) VALUES (1)");
    seed.close();

    const dbInstance = createDb({
      url: dbPath,
      schema: {
        todos: table("todos", {
          id: column.integer().primaryKey(),
          done: column.boolean().notNull().default(false),
          priority: column.enum(["low", "high"]).notNull().default("low"),
          tags: column.json<string[]>(),
          title: column.text().check(sql`length("title") > 0`),
        }),
      },
    });
    await dbPush({ projectRoot: tmpDir, dbInstance });
    const db = dbInstance._db;

    expect(db.query("SELECT done, priority, tags FROM todos").get()).toEqual({
      done: 0,
      priority: "low",
      tags: null,
    });
    expect(() => db.run("UPDATE todos SET done = 5")).toThrow(/CHECK constraint failed/);
    expect(() => db.run("UPDATE todos SET priority = 'urgent'")).toThrow(/CHECK constraint failed/);
    expect(() => db.run("UPDATE todos SET tags = 'not json'")).toThrow(/CHECK constraint failed/);
    expect(() => db.run("UPDATE todos SET title = ''")).toThrow(/CHECK constraint failed/);
    // The added columns' CHECKs are found again, so a second push refuses nothing.
    await dbPush({ projectRoot: tmpDir, dbInstance });
  });

  it("refuses a new foreign key on an existing table, names it, and changes nothing", async () => {
    const dbPath = join(tmpDir, "app.db");
    const seed = new Database(dbPath);
    seed.exec('CREATE TABLE "users" ("id" TEXT PRIMARY KEY)');
    seed.exec('CREATE TABLE "posts" ("id" INTEGER PRIMARY KEY)');
    seed.close();

    const users = table("users", { id: column.uuid().primaryKey() });
    const dbInstance = createDb({
      url: dbPath,
      schema: {
        users,
        posts: table("posts", {
          id: column.integer().primaryKey(),
          title: column.text(),
          authorId: column.uuid().references(users.id),
        }),
        tags: table("tags", { id: column.integer().primaryKey() }),
      },
    });

    const err = await dbPush({ projectRoot: tmpDir, dbInstance }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CLIError);
    const message = (err as CLIError).message;
    expect(message).toContain('"posts"."authorId"');
    expect(message).toContain("foreign key");
    expect(message).toContain("db/migrations/");
    expect(message).toContain("db:migrate");

    const db = dbInstance._db;
    const cols = db.query("PRAGMA table_info(posts)").all() as { name: string }[];
    expect(cols.map((c) => c.name)).toEqual(["id"]);
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'tags'").get()).toBeNull();
  });

  it("refuses a foreign key added to an existing column", async () => {
    const dbPath = join(tmpDir, "app.db");
    const seed = new Database(dbPath);
    seed.exec('CREATE TABLE "users" ("id" TEXT PRIMARY KEY)');
    seed.exec('CREATE TABLE "posts" ("id" INTEGER PRIMARY KEY, "authorId" TEXT)');
    seed.close();

    const users = table("users", { id: column.text().primaryKey() });
    const dbInstance = createDb({
      url: dbPath,
      schema: {
        users,
        posts: table("posts", {
          id: column.integer().primaryKey(),
          authorId: column.text().references(users.id, { onDelete: "cascade" }),
        }),
      },
    });
    await expect(dbPush({ projectRoot: tmpDir, dbInstance })).rejects.toThrow(
      /"posts"."authorId".*foreign key/,
    );
  });

  it("a hand-made table with an equivalent CHECK is accepted silently", async () => {
    const dbPath = join(tmpDir, "app.db");
    const seed = new Database(dbPath);
    seed.exec(`CREATE TABLE posts (
      id INTEGER PRIMARY KEY,
      status TEXT CHECK(status IN ('draft','published')),
      done INTEGER,
      CHECK ( Done in ( 0 , 1 ) )
    )`);
    seed.close();

    const dbInstance = createDb({
      url: dbPath,
      schema: {
        posts: table("posts", {
          id: column.integer().primaryKey(),
          status: column.enum(["draft", "published"]),
          done: column.boolean(),
          title: column.text(),
        }),
      },
    });
    const warnings = applySchema(dbInstance._db, dbInstance._config.schema ?? {});
    expect(warnings).toEqual([]);
    const cols = dbInstance._db.query("PRAGMA table_info(posts)").all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain("title");
  });

  it("a string literal's case and spacing still count: 'Draft' is not 'draft'", () => {
    const db = new Database(join(tmpDir, "app.db"));
    db.exec(`CREATE TABLE posts (status TEXT CHECK (status IN ('Draft', 'published')))`);
    const warnings = applySchema(db, {
      posts: table("posts", { status: column.enum(["draft", "published"]) }),
    });
    expect(warnings).toHaveLength(1);
  });

  it("a different CHECK on an existing column warns, names it, and the push continues", async () => {
    const dbPath = join(tmpDir, "app.db");
    const first = createDb({
      url: dbPath,
      schema: { posts: table("posts", { status: column.enum(["draft", "published"]) }) },
    });
    await dbPush({ projectRoot: tmpDir, dbInstance: first });
    first._db.close();

    const second = createDb({
      url: dbPath,
      schema: {
        posts: table("posts", {
          status: column.enum(["draft", "published", "archived"]),
          title: column.text(),
        }),
      },
    });
    const warnings = applySchema(second._db, second._config.schema ?? {});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"posts"."status"');
    expect(warnings[0]).toContain(`CHECK ("status" IN ('draft', 'published', 'archived'))`);
    expect(warnings[0]).toContain("db/migrations/");
    const cols = second._db.query("PRAGMA table_info(posts)").all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain("title");

    const logged: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => void logged.push(args.join(" "));
    try {
      await dbPush({ projectRoot: tmpDir, dbInstance: second });
    } finally {
      console.warn = original;
    }
    expect(logged.join("\n")).toContain('"posts"."status"');
  });

  it("runs its statements in one transaction: a failure leaves nothing applied", () => {
    const db = new Database(join(tmpDir, "app.db"));
    db.exec('CREATE TABLE "posts" ("id" INTEGER PRIMARY KEY)');
    db.run("INSERT INTO posts (id) VALUES (1)");
    // SQLite refuses a NOT NULL column without a default on a table with rows.
    expect(() =>
      applySchema(db, {
        aaa: table("aaa", { id: column.integer().primaryKey() }),
        posts: table("posts", {
          id: column.integer().primaryKey(),
          note: column.text(),
          title: column.text().notNull(),
        }),
      }),
    ).toThrow(/NOT NULL/);
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'aaa'").get()).toBeNull();
    const cols = db.query("PRAGMA table_info(posts)").all() as { name: string }[];
    expect(cols.map((c) => c.name)).toEqual(["id"]);
  });

  it("refuses a new column whose default is an expression, which SQLite cannot add", async () => {
    const dbPath = join(tmpDir, "app.db");
    const seed = new Database(dbPath);
    seed.exec('CREATE TABLE "posts" ("id" INTEGER PRIMARY KEY)');
    seed.close();

    const dbInstance = createDb({
      url: dbPath,
      schema: {
        posts: table("posts", {
          id: column.integer().primaryKey(),
          createdAt: column.timestamp().notNull().defaultNow(),
        }),
      },
    });
    const err = await dbPush({ projectRoot: tmpDir, dbInstance }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CLIError);
    expect((err as CLIError).message).toContain('"posts"."createdAt"');
    expect((err as CLIError).message).toContain("expression default");
  });
});

// ---------------------------------------------------------------------------
// Task 2: db:migrate — apply SQL files with tracking
// ---------------------------------------------------------------------------
describe("db:migrate: pending migration application", () => {
  let dbPath: string;
  let migrationsDir: string;

  beforeEach(() => {
    dbPath = join(tmpDir, "test.db");
    migrationsDir = join(tmpDir, "migrations");
    mkdirSync(migrationsDir, { recursive: true });
  });

  // A string sort puts 0002_x before 001_init, so a new four-digit migration ran before the
  // table it alters existed.
  it("orders by number, so a four-digit migration runs after a legacy three-digit one", async () => {
    writeFileSync(
      join(migrationsDir, "001_init.sql"),
      "CREATE TABLE users (id INTEGER PRIMARY KEY);",
    );
    writeFileSync(
      join(migrationsDir, "0002_add-email.sql"),
      "ALTER TABLE users ADD COLUMN email TEXT;",
    );
    writeFileSync(
      join(migrationsDir, "10_add-name.sql"),
      "ALTER TABLE users ADD COLUMN name TEXT;",
    );

    await dbMigrate({ dbPath, migrationsDir });

    expect(getAppliedMigrations(new Database(dbPath))).toEqual([
      "001_init.sql",
      "0002_add-email.sql",
      "10_add-name.sql",
    ]);
  });

  it("applies pending migrations in lexicographic order", async () => {
    writeFileSync(
      join(migrationsDir, "002_add_email.sql"),
      `ALTER TABLE users ADD COLUMN email TEXT;`,
    );
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);`,
    );

    await dbMigrate({ dbPath, migrationsDir });

    const db = new Database(dbPath);
    const cols = db.query("PRAGMA table_info(users)").all() as { name: string }[];
    expect(cols.map((c) => c.name)).toContain("email");
  });

  it("records applied migrations in _migrations table", async () => {
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY);`,
    );

    await dbMigrate({ dbPath, migrationsDir });

    const db = new Database(dbPath);
    const applied = getAppliedMigrations(db);
    expect(applied).toEqual(["001_create_users.sql"]);
  });

  it("skips already-applied migrations on re-run", async () => {
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY);`,
    );

    await dbMigrate({ dbPath, migrationsDir });

    // Second call — migration should be skipped (no error thrown)
    await expect(dbMigrate({ dbPath, migrationsDir })).resolves.toBeUndefined();

    const db = new Database(dbPath);
    const applied = getAppliedMigrations(db);
    expect(applied).toHaveLength(1);
  });

  it("applies only new migrations on re-run", async () => {
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY);`,
    );
    await dbMigrate({ dbPath, migrationsDir });

    writeFileSync(
      join(migrationsDir, "002_add_email.sql"),
      `ALTER TABLE users ADD COLUMN email TEXT;`,
    );
    await dbMigrate({ dbPath, migrationsDir });

    const db = new Database(dbPath);
    const applied = getAppliedMigrations(db);
    expect(applied).toEqual(["001_create_users.sql", "002_add_email.sql"]);
  });

  it("throws CLIError when migrations directory does not exist", async () => {
    await expect(dbMigrate({ dbPath, migrationsDir: join(tmpDir, "nonexistent") })).rejects.toThrow(
      CLIError,
    );
  });

  it("does not apply .down.sql files as up migrations", async () => {
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY);`,
    );
    writeFileSync(join(migrationsDir, "001_create_users.down.sql"), `DROP TABLE users;`);

    await dbMigrate({ dbPath, migrationsDir });

    const db = new Database(dbPath);
    const applied = getAppliedMigrations(db);
    expect(applied).toEqual(["001_create_users.sql"]);
  });
});

describe("db:migrate: schema drift hint", () => {
  const HINT = "db/index.ts has changes the database does not: run `bun run db:push`";
  let dbPath: string;
  let migrationsDir: string;
  let logged: string[];
  let originalLog: typeof console.log;

  beforeEach(() => {
    dbPath = join(tmpDir, "test.db");
    migrationsDir = join(tmpDir, "migrations");
    mkdirSync(migrationsDir, { recursive: true });
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);`,
    );
    logged = [];
    originalLog = console.log;
    console.log = (...args: unknown[]) => void logged.push(args.join(" "));
  });

  afterEach(() => {
    console.log = originalLog;
  });

  function hints(): string[] {
    return logged.filter((line) => line.includes(HINT));
  }

  it("a column in the schema but not the database: prints the hint once, after migrating", async () => {
    const schema = {
      users: table("users", {
        id: column.integer().primaryKey(),
        name: column.text().notNull(),
        email: column.text(),
      }),
    };
    await dbMigrate({ dbPath, migrationsDir, schema });
    expect(hints()).toHaveLength(1);
    expect(logged.at(-1)).toContain(HINT);
  });

  it("a table in the schema but not the database: prints the hint", async () => {
    const schema = {
      users: table("users", { id: column.integer().primaryKey(), name: column.text() }),
      posts: table("posts", { id: column.integer().primaryKey() }),
    };
    await dbMigrate({ dbPath, migrationsDir, schema });
    expect(hints()).toHaveLength(1);
  });

  it("no pending migrations: still prints the hint when the schema has drifted", async () => {
    await dbMigrate({ dbPath, migrationsDir });
    logged = [];
    const schema = {
      users: table("users", { id: column.integer().primaryKey(), bio: column.text() }),
    };
    await dbMigrate({ dbPath, migrationsDir, schema });
    expect(hints()).toHaveLength(1);
  });

  it("schema matches the database: prints no hint", async () => {
    const schema = {
      users: table("users", { id: column.integer().primaryKey(), name: column.text() }),
    };
    await dbMigrate({ dbPath, migrationsDir, schema });
    expect(hints()).toHaveLength(0);
  });

  it("no schema given: prints no hint", async () => {
    await dbMigrate({ dbPath, migrationsDir });
    expect(hints()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Task 3: db:rollback — revert the most recent migration
// ---------------------------------------------------------------------------
describe("db:rollback: revert last migration", () => {
  let dbPath: string;
  let migrationsDir: string;

  beforeEach(() => {
    dbPath = join(tmpDir, "test.db");
    migrationsDir = join(tmpDir, "migrations");
    mkdirSync(migrationsDir, { recursive: true });
  });

  async function applyTwo(): Promise<void> {
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);`,
    );
    writeFileSync(join(migrationsDir, "001_create_users.down.sql"), `DROP TABLE users;`);
    writeFileSync(
      join(migrationsDir, "002_add_posts.sql"),
      `CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT);`,
    );
    writeFileSync(join(migrationsDir, "002_add_posts.down.sql"), `DROP TABLE posts;`);
    await dbMigrate({ dbPath, migrationsDir });
  }

  it("removes only the latest migration from _migrations", async () => {
    await applyTwo();
    await dbRollback({ dbPath, migrationsDir });

    const db = new Database(dbPath);
    const applied = getAppliedMigrations(db);
    expect(applied).toEqual(["001_create_users.sql"]);
  });

  it("reverts the database changes made by the last migration", async () => {
    await applyTwo();
    await dbRollback({ dbPath, migrationsDir });

    // posts table should no longer exist after rollback
    const db = new Database(dbPath);
    const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[];
    expect(tables.find((t) => t.name === "posts")).toBeUndefined();
    expect(tables.find((t) => t.name === "users")).toBeDefined();
  });

  it("throws CLIError when no migrations are recorded", async () => {
    const db = new Database(dbPath);
    ensureMigrationsTable(db);

    await expect(dbRollback({ dbPath, migrationsDir })).rejects.toThrow(CLIError);
  });

  it("throws CLIError when down migration file is missing", async () => {
    writeFileSync(
      join(migrationsDir, "001_create_users.sql"),
      `CREATE TABLE users (id INTEGER PRIMARY KEY);`,
    );
    // No .down.sql provided
    await dbMigrate({ dbPath, migrationsDir });

    await expect(dbRollback({ dbPath, migrationsDir })).rejects.toThrow(CLIError);
  });
});

// ---------------------------------------------------------------------------
// Task 4: db:seed — run seed file with --reset
// ---------------------------------------------------------------------------
describe("db:seed: seed file discovery and execution", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = join(tmpDir, "test.db");
  });

  function buildDb(): ReturnType<typeof createDb> {
    const inst = createDb({
      url: dbPath,
      schema: {
        users: table("users", {
          id: column.integer().primaryKey(),
          name: column.text().notNull(),
        }),
      },
    });
    if (!inst._config.schema) throw new Error("Schema is missing");
    applySchema(inst._db, inst._config.schema);
    return inst;
  }

  it("throws CLIError when db/seed.ts does not exist", async () => {
    const dbInstance = buildDb();
    await expect(dbSeed({ projectRoot: tmpDir, reset: false, dbInstance })).rejects.toThrow(
      CLIError,
    );
  });

  it("runs the default export function from db/seed.ts", async () => {
    const dbInstance = buildDb();

    writeFileSync(
      join(tmpDir, "db", "seed.ts"),
      `import { Database } from "bun:sqlite";
export default function(db: Database) {
  db.run("INSERT INTO users (name) VALUES (?)", ["Alice"]);
}
`,
    );

    await dbSeed({ projectRoot: tmpDir, reset: false, dbInstance });

    const users = dbInstance._db.query("SELECT name FROM users").all() as { name: string }[];
    expect(users).toHaveLength(1);
    expect(users[0].name).toBe("Alice");
  });

  it("--reset clears existing rows before seeding", async () => {
    const dbInstance = buildDb();
    dbInstance._db.run("INSERT INTO users (name) VALUES (?)", ["OldUser"]);

    writeFileSync(
      join(tmpDir, "db", "seed.ts"),
      `import { Database } from "bun:sqlite";
export default function(db: Database) {
  db.run("INSERT INTO users (name) VALUES (?)", ["NewUser"]);
}
`,
    );

    await dbSeed({ projectRoot: tmpDir, reset: true, dbInstance });

    const users = dbInstance._db.query("SELECT name FROM users").all() as { name: string }[];
    expect(users).toHaveLength(1);
    expect(users[0].name).toBe("NewUser");
  });

  it("--reset restarts AUTOINCREMENT ids, so a seed that references id 1 still works", async () => {
    const dbInstance = createDb({
      url: dbPath,
      schema: {
        posts: table("posts", {
          id: column.integer().primaryKey().autoIncrement(),
          title: column.text().notNull(),
        }),
      },
    });
    if (!dbInstance._config.schema) throw new Error("Schema is missing");
    applySchema(dbInstance._db, dbInstance._config.schema);
    for (const title of ["a", "b", "c"]) {
      dbInstance._db.run("INSERT INTO posts (title) VALUES (?)", [title]);
    }

    writeFileSync(
      join(tmpDir, "db", "seed.ts"),
      `import { Database } from "bun:sqlite";
export default function(db: Database) {
  db.run("INSERT INTO posts (title) VALUES (?)", ["first"]);
}
`,
    );

    await dbSeed({ projectRoot: tmpDir, reset: true, dbInstance });

    const posts = dbInstance._db.query("SELECT id, title FROM posts").all();
    expect(posts).toEqual([{ id: 1, title: "first" }]);
  });

  it("--reset does not clear _migrations table", async () => {
    const dbInstance = buildDb();
    ensureMigrationsTable(dbInstance._db);
    dbInstance._db.run("INSERT INTO _migrations (filename, applied_at) VALUES (?, ?)", [
      "001.sql",
      new Date().toISOString(),
    ]);

    writeFileSync(join(tmpDir, "db", "seed.ts"), `export default function() {}`);

    await dbSeed({ projectRoot: tmpDir, reset: true, dbInstance });

    const migrations = getAppliedMigrations(dbInstance._db);
    expect(migrations).toHaveLength(1);
  });

  it("seed function receives the Database instance", async () => {
    const dbInstance = buildDb();
    // const receivedDb: unknown = null;

    writeFileSync(
      join(tmpDir, "db", "seed.ts"),
      // The seed file writes a sentinel value via the received db
      `import { Database } from "bun:sqlite";
export default function(db: Database) {
  db.run("INSERT INTO users (name) VALUES (?)", ["SeedReceived"]);
}
`,
    );

    await dbSeed({ projectRoot: tmpDir, reset: false, dbInstance });

    const rows = dbInstance._db.query("SELECT name FROM users").all() as { name: string }[];
    expect(rows.find((r) => r.name === "SeedReceived")).toBeDefined();
  });

  it("runs the seed with foreign keys enforced, with and without --reset", async () => {
    const users = table("users", { id: column.uuid().primaryKey() });
    const inst = createDb({
      url: join(tmpDir, "seed-fk.db"),
      schema: {
        users,
        posts: table("posts", { authorId: column.uuid().notNull().references(users.id) }),
      },
    });
    applySchema(inst._db, inst._config.schema ?? {});
    writeFileSync(
      join(tmpDir, "db", "seed.ts"),
      `export default (db) => { db.run("INSERT INTO posts (authorId) VALUES ('nobody')"); };`,
    );
    await expect(dbSeed({ projectRoot: tmpDir, reset: false, dbInstance: inst })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
    await expect(dbSeed({ projectRoot: tmpDir, reset: true, dbInstance: inst })).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  it("throws CLIError when seed default export is not a function", async () => {
    const dbInstance = buildDb();
    writeFileSync(join(tmpDir, "db", "seed.ts"), `export default 42;`);

    await expect(dbSeed({ projectRoot: tmpDir, reset: false, dbInstance })).rejects.toThrow(
      CLIError,
    );
  });
});

// ---------------------------------------------------------------------------
// PRD-108: db:studio is removed; the Studio database panel is the one database UI
// ---------------------------------------------------------------------------
const CLI_ENTRY = join(import.meta.dir, "..", "src", "index.ts");

function runCli(args: string[], cwd = tmpDir): { exitCode: number; stdout: string } {
  const proc = Bun.spawnSync(["bun", CLI_ENTRY, ...args], { cwd });
  return { exitCode: proc.exitCode, stdout: `${proc.stdout.toString()}${proc.stderr.toString()}` };
}

describe("db:studio: removed", () => {
  it("db:studio is an unknown command", () => {
    const result = runCli(["db:studio"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("Unknown command: db:studio");
  });

  it("db help lists the remaining commands and not db:studio", () => {
    const result = runCli(["db"]);
    expect(result.exitCode).toBe(0);
    for (const name of ["db:new", "db:push", "db:migrate", "db:rollback", "db:seed"]) {
      expect(result.stdout).toContain(name);
    }
    expect(result.stdout).not.toContain("db:studio");
  });
});

describe("compareMigrations()", () => {
  it("sorts by numeric prefix, then by the whole name", () => {
    const names = ["0002_b.sql", "001_init.sql", "0002_a.sql", "notes.sql", "10_c.sql"];
    expect(names.sort(compareMigrations)).toEqual([
      "notes.sql",
      "001_init.sql",
      "0002_a.sql",
      "0002_b.sql",
      "10_c.sql",
    ]);
  });

  it("matches a string sort for names of the same width", () => {
    const names = ["0003_c.sql", "0001_a.sql", "0002_b.sql"];
    expect([...names].sort(compareMigrations)).toEqual([...names].sort());
  });
});

// ---------------------------------------------------------------------------
// PRD-54 FR2: db:new creates the next numbered migration pair
// ---------------------------------------------------------------------------
describe("db:new: the next migration pair", () => {
  function migrationsDir(): string {
    return join(tmpDir, "db", "migrations");
  }

  function quietly<T>(fn: () => T): T {
    const original = console.log;
    console.log = () => {};
    try {
      return fn();
    } finally {
      console.log = original;
    }
  }

  it("starts at 0001 when db/migrations has no migrations", () => {
    mkdirSync(migrationsDir());
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "create-todos" }));
    expect(created).toEqual({
      up: join(migrationsDir(), "0001_create-todos.sql"),
      down: join(migrationsDir(), "0001_create-todos.down.sql"),
    });
    expect(readdirSync(migrationsDir()).sort()).toEqual([
      "0001_create-todos.down.sql",
      "0001_create-todos.sql",
    ]);
  });

  it("numbers after the highest existing migration, not the count of files", () => {
    mkdirSync(migrationsDir());
    for (const file of ["0001_init.sql", "0001_init.down.sql", "0007_tags.sql", "notes.txt"]) {
      writeFileSync(join(migrationsDir(), file), "");
    }
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "add-due-date" }));
    expect(created.up).toBe(join(migrationsDir(), "0008_add-due-date.sql"));
    expect(created.down).toBe(join(migrationsDir(), "0008_add-due-date.down.sql"));
  });

  it("reads numbers with fewer than four digits and still writes four", () => {
    mkdirSync(migrationsDir());
    writeFileSync(join(migrationsDir(), "002_add_posts.sql"), "");
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "x" }));
    expect(created.up).toBe(join(migrationsDir(), "0003_x.sql"));
  });

  it("creates db/migrations when db/ exists without it", () => {
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "init" }));
    expect(existsSync(created.up)).toBe(true);
    expect(existsSync(created.down)).toBe(true);
  });

  it("writes one comment line in each file and nothing else", () => {
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "add-due-date" }));
    for (const path of [created.up, created.down]) {
      const lines = readFileSync(path, "utf8").trimEnd().split("\n");
      expect(lines).toHaveLength(1);
      expect(lines[0]?.startsWith("-- ")).toBe(true);
    }
  });

  it("prints both paths", () => {
    const lines: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => lines.push(args.join(" "));
    try {
      dbNew({ projectRoot: tmpDir, name: "add-due-date" });
    } finally {
      console.log = original;
    }
    const output = lines.join("\n");
    expect(output).toContain(join("db", "migrations", "0001_add-due-date.sql"));
    expect(output).toContain(join("db", "migrations", "0001_add-due-date.down.sql"));
  });

  // A "--" inside a block comment is not a line comment: stripped in the wrong order, the
  // block comment's closer is lost and its text counts as SQL.
  for (const body of ["/* -- */\n", "/* a\n -- b */ ;\n", "-- one\n/* two */\n"]) {
    it(`db:migrate refuses a migration of comments only: ${JSON.stringify(body)}`, async () => {
      mkdirSync(migrationsDir());
      writeFileSync(join(migrationsDir(), "0001_x.sql"), body);
      const dbPath = join(tmpDir, "test.db");
      await expect(dbMigrate({ dbPath, migrationsDir: migrationsDir() })).rejects.toThrow(
        "0001_x.sql has no SQL yet",
      );
    });
  }

  it("a leftover .down.sql keeps its number, and nothing is overwritten", () => {
    mkdirSync(migrationsDir());
    writeFileSync(join(migrationsDir(), "0001_add-due-date.down.sql"), "DROP TABLE kept;\n");
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "add-due-date" }));
    expect(created.up).toBe(join(migrationsDir(), "0002_add-due-date.sql"));
    expect(readFileSync(join(migrationsDir(), "0001_add-due-date.down.sql"), "utf8")).toBe(
      "DROP TABLE kept;\n",
    );
  });

  // Recording an unwritten migration as applied would skip the SQL written into it later.
  it("db:migrate refuses the new migration until it has SQL, and records nothing", async () => {
    quietly(() => dbNew({ projectRoot: tmpDir, name: "add-due-date" }));
    const dbPath = join(tmpDir, "test.db");
    await expect(dbMigrate({ dbPath, migrationsDir: migrationsDir() })).rejects.toThrow(
      "0001_add-due-date.sql has no SQL yet",
    );
    expect(getAppliedMigrations(new Database(dbPath))).toEqual([]);
  });

  it("the pair applies and rolls back once the SQL is written", async () => {
    const created = quietly(() => dbNew({ projectRoot: tmpDir, name: "create-tags" }));
    writeFileSync(
      created.up,
      `${readFileSync(created.up, "utf8")}CREATE TABLE tags (id INTEGER);\n`,
    );
    const dbPath = join(tmpDir, "test.db");
    await dbMigrate({ dbPath, migrationsDir: migrationsDir() });
    expect(getAppliedMigrations(new Database(dbPath))).toEqual(["0001_create-tags.sql"]);
    await expect(dbRollback({ dbPath, migrationsDir: migrationsDir() })).rejects.toThrow(
      "0001_create-tags.down.sql has no SQL yet",
    );
    writeFileSync(created.down, "DROP TABLE tags;\n");
    await dbRollback({ dbPath, migrationsDir: migrationsDir() });
    expect(getAppliedMigrations(new Database(dbPath))).toEqual([]);
  });

  for (const name of ["AddDueDate", "add_due_date", "add due date", "-add", "add-", "add--date"]) {
    it(`refuses "${name}": not kebab-case`, () => {
      expect(() => dbNew({ projectRoot: tmpDir, name })).toThrow(/kebab-case/);
      expect(existsSync(migrationsDir())).toBe(false);
    });
  }

  it("refuses a missing name with the usage", () => {
    expect(() => dbNew({ projectRoot: tmpDir, name: undefined })).toThrow(/fast db:new <name>/);
  });

  it("refuses an app with no db/ folder and creates nothing", () => {
    rmSync(join(tmpDir, "db"), { recursive: true });
    expect(() => dbNew({ projectRoot: tmpDir, name: "add-due-date" })).toThrow(CLIError);
    expect(() => dbNew({ projectRoot: tmpDir, name: "add-due-date" })).toThrow(/no db\/ folder/);
    expect(existsSync(join(tmpDir, "db"))).toBe(false);
  });
});

describe("db:new: the command", () => {
  it("creates the pair and prints both paths", () => {
    const result = runCli(["db:new", "add-due-date"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(join("db", "migrations", "0001_add-due-date.sql"));
    expect(result.stdout).toContain(join("db", "migrations", "0001_add-due-date.down.sql"));
    expect(existsSync(join(tmpDir, "db", "migrations", "0001_add-due-date.sql"))).toBe(true);
  });

  it("exits 1 on a name that is not kebab-case", () => {
    const result = runCli(["db:new", "AddDueDate"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("kebab-case");
  });

  it("exits 1 without a name", () => {
    const result = runCli(["db:new"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("fast db:new <name>");
  });

  it("exits 1 in an app with no db/ folder", () => {
    rmSync(join(tmpDir, "db"), { recursive: true });
    const result = runCli(["db:new", "add-due-date"]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("no db/ folder");
  });
});
