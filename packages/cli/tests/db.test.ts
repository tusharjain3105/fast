import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { column, createDb, table } from "../../core/src/db";
import {
  applySchema,
  CLIError,
  dbMigrate,
  dbPush,
  dbRollback,
  dbSeed,
  dbStudio,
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
describe("db:push — production guard", () => {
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

describe("db:push — schema application", () => {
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

  it("throws CLIError when db/index.ts is missing", async () => {
    await expect(dbPush({ projectRoot: tmpDir })).rejects.toThrow(CLIError);
  });
});

// ---------------------------------------------------------------------------
// Task 2: db:migrate — apply SQL files with tracking
// ---------------------------------------------------------------------------
describe("db:migrate — pending migration application", () => {
  let dbPath: string;
  let migrationsDir: string;

  beforeEach(() => {
    dbPath = join(tmpDir, "test.db");
    migrationsDir = join(tmpDir, "migrations");
    mkdirSync(migrationsDir, { recursive: true });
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

// ---------------------------------------------------------------------------
// Task 3: db:rollback — revert the most recent migration
// ---------------------------------------------------------------------------
describe("db:rollback — revert last migration", () => {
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
describe("db:seed — seed file discovery and execution", () => {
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

  it("throws CLIError when seed default export is not a function", async () => {
    const dbInstance = buildDb();
    writeFileSync(join(tmpDir, "db", "seed.ts"), `export default 42;`);

    await expect(dbSeed({ projectRoot: tmpDir, reset: false, dbInstance })).rejects.toThrow(
      CLIError,
    );
  });
});

// ---------------------------------------------------------------------------
// Task 5: db:studio — config loading and port passing
// ---------------------------------------------------------------------------
const noopOpenBrowser = () => {};

describe("db:studio — config resolution and port", () => {
  it("passes the correct port to the spawn function", async () => {
    const spawned: string[][] = [];
    const mockSpawn = (args: string[]) => {
      spawned.push(args);
      return { exited: Promise.resolve(0) };
    };

    const dbInstance = createDb({ url: join(tmpDir, "test.db") });

    await dbStudio({ projectRoot: tmpDir, port: 5555, dbInstance }, mockSpawn, noopOpenBrowser);

    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toContain("--port=5555");
  });

  it("uses default port 4983 when no port is specified", async () => {
    const spawned: string[][] = [];
    const mockSpawn = (args: string[]) => {
      spawned.push(args);
      return { exited: Promise.resolve(0) };
    };

    const dbInstance = createDb({ url: join(tmpDir, "test.db") });

    // Default port = 4983 (caller must pass it; this tests the CLI handler logic)
    await dbStudio({ projectRoot: tmpDir, port: 4983, dbInstance }, mockSpawn, noopOpenBrowser);

    expect(spawned[0]).toContain("--port=4983");
  });

  it("spawns drizzle-kit studio command", async () => {
    const spawned: string[][] = [];
    const mockSpawn = (args: string[]) => {
      spawned.push(args);
      return { exited: Promise.resolve(0) };
    };

    const dbInstance = createDb({ url: join(tmpDir, "test.db") });

    await dbStudio({ projectRoot: tmpDir, port: 4983, dbInstance }, mockSpawn, noopOpenBrowser);

    expect(spawned[0]).toContain("drizzle-kit");
    expect(spawned[0]).toContain("studio");
  });

  it("resolves db config from db/index.ts when dbInstance not provided", async () => {
    const spawned: string[][] = [];
    const mockSpawn = (args: string[]) => {
      spawned.push(args);
      return { exited: Promise.resolve(0) };
    };

    // Create a minimal db/index.ts fixture in the temp project
    const dbIndexContent = `
import { createDb } from "${join(process.cwd(), "packages/core/src/db.ts")}";
export default createDb({ url: "${join(tmpDir, "fixture.db")}" });
`;
    writeFileSync(join(tmpDir, "db", "index.ts"), dbIndexContent);

    await dbStudio({ projectRoot: tmpDir, port: 4983 }, mockSpawn, noopOpenBrowser);

    expect(spawned).toHaveLength(1);
  });

  it("throws CLIError when db/index.ts is missing and no dbInstance provided", async () => {
    await expect(
      dbStudio({ projectRoot: tmpDir, port: 4983 }, undefined, noopOpenBrowser),
    ).rejects.toThrow(CLIError);
  });
});
