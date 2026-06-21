import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { ConfigError, createDb, integer, sqliteTable, text } from "../src/index";

// ---------------------------------------------------------------------------
// Task 5: Environment-based adapter switching
// ---------------------------------------------------------------------------

const items = sqliteTable("items", {
  id: integer("id").primaryKey(),
  label: text("label").notNull(),
});

describe("createDb() — environment variable adapter switching", () => {
  let originalAdapter: string | undefined;
  let originalDbUrl: string | undefined;

  beforeEach(() => {
    originalAdapter = Bun.env.DB_ADAPTER;
    originalDbUrl = Bun.env.DATABASE_URL;
  });

  afterEach(() => {
    if (originalAdapter === undefined) {
      delete Bun.env.DB_ADAPTER;
    } else {
      Bun.env.DB_ADAPTER = originalAdapter;
    }
    if (originalDbUrl === undefined) {
      delete Bun.env.DATABASE_URL;
    } else {
      Bun.env.DATABASE_URL = originalDbUrl;
    }
  });

  it("uses DB_ADAPTER env var when adapter is not explicitly configured", () => {
    Bun.env.DB_ADAPTER = "sqlite";
    const db = createDb({ schema: { items } });
    expect(db).toBeDefined();
    expect(db.$client).toBeDefined();
  });

  it("explicit config.adapter wins over DB_ADAPTER env var", () => {
    Bun.env.DB_ADAPTER = "postgres";
    // postgres requires a URL; explicit sqlite config should win and not need one
    const db = createDb({ adapter: "sqlite", schema: { items } });
    expect(db).toBeDefined();
    expect(db.$client).toBeDefined();
  });

  it("explicit config.url wins over DATABASE_URL env var", () => {
    Bun.env.DATABASE_URL = "postgres://should-not-be-used";
    const db = createDb({ adapter: "sqlite", url: ":memory:", schema: { items } });
    expect(db.$client).toBeDefined();
  });

  it("throws ConfigError for invalid DB_ADAPTER env value", () => {
    Bun.env.DB_ADAPTER = "invalid-driver";
    expect(() => createDb({ schema: { items } })).toThrow(ConfigError);
  });
});
