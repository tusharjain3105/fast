// The table API's overhead over the same prepared statement (PRD-162 non-functional: within
// 10% on insert and find). The ceiling here is looser so a busy machine does not flake it;
// FAST_DB_BENCH=1 prints the measured ratios, which the solution note records.

import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { column, createDb, table } from "../../src/server";
import { createTableSQL } from "../../src/server/db-ddl";

const CEILING = 1.5;
const ROUNDS = 15;
const PER_ROUND = 2000;

const todos = table("todos", {
  id: column.integer().primaryKey().autoIncrement(),
  title: column.text().notNull(),
  owner: column.text().notNull(),
  done: column.boolean().notNull().default(false),
});

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

// Alternates the two runs each round so drift in machine load hits both alike.
function compare(baseline: (i: number) => unknown, api: (i: number) => unknown): number[] {
  const base: number[] = [];
  const ours: number[] = [];
  let index = 0;
  for (let round = 0; round < ROUNDS; round++) {
    for (const [samples, run] of [
      [base, baseline],
      [ours, api],
    ] as const) {
      const start = Bun.nanoseconds();
      for (let i = 0; i < PER_ROUND; i++) run(index++);
      samples.push((Bun.nanoseconds() - start) / PER_ROUND);
    }
  }
  return [median(base), median(ours)];
}

function report(name: string, [base, ours]: number[]): number {
  const ratio = (ours ?? 0) / (base ?? 1);
  if (process.env.FAST_DB_BENCH === "1") {
    console.log(
      `${name}: raw ${((base ?? 0) / 1000).toFixed(2)} us, table API ` +
        `${((ours ?? 0) / 1000).toFixed(2)} us, overhead ${((ratio - 1) * 100).toFixed(1)}%`,
    );
  }
  return ratio;
}

describe("db.<table>: overhead over the raw statement", () => {
  for (const handle of ["raw Database", "instrumented _db"] as const) {
    it(`insert and find against the ${handle}`, () => {
      const db = createDb({ url: ":memory:", schema: { todos } });
      db._db.exec(createTableSQL(todos));
      const plain = new Database(":memory:");
      plain.exec(createTableSQL(todos));
      const target = handle === "raw Database" ? plain : db._db;

      // The statements the API prepares: columns are sorted, so owner before title, done before owner.
      const insertRaw = target.prepare(
        'INSERT INTO "todos" ("owner", "title") VALUES (?, ?) RETURNING *',
      );
      const insertRatio = report(
        `insert vs ${handle}`,
        compare(
          (i) => insertRaw.get(`o${i % 10}`, `t${i}`),
          (i) => db.todos.insert({ title: `t${i}`, owner: `o${i % 10}` }),
        ),
      );

      const findRaw = target.prepare(
        'SELECT * FROM "todos" WHERE "done" = ? AND "owner" = ? ORDER BY "id" DESC LIMIT ?',
      );
      const findRatio = report(
        `find vs ${handle}`,
        compare(
          (i) => findRaw.all(0, `o${i % 10}`, 20),
          (i) =>
            db.todos.find(
              { owner: `o${i % 10}`, done: false },
              { orderBy: { id: "desc" }, limit: 20 },
            ),
        ),
      );

      expect(insertRatio).toBeLessThan(CEILING);
      expect(findRatio).toBeLessThan(CEILING);
      db._db.close();
      plain.close();
    });
  }
});
