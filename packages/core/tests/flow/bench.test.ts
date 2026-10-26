// The step's speed ceiling (PRD-149 non-functional). The design measured 0.08 ms for a
// full step and 0.003 ms for a duplicate or a load on file SQLite; these ceilings are
// many times that, so a busy machine or a parallel test run does not flake them.

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createFlowEngine, createSqliteFlowStore, flow } from "../../src/flow";
import type { FlowEngine, FlowStore } from "../../src/flow";
import { _resetFlowRegistry } from "../../src/flow/registry";

const STEP_CEILING_MS = 1;
const READ_CEILING_MS = 0.5;
const RUNS = 2000;
const SAMPLES = 400;

let dir: string;
let store: FlowStore;
let engine: FlowEngine;

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

async function timeEach(count: number, fn: (index: number) => Promise<unknown>): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Bun.nanoseconds();
    await fn(i);
    samples.push((Bun.nanoseconds() - start) / 1e6);
  }
  return median(samples);
}

// Every step does what the design measured: duplicate check, load, rev-checked update,
// event row, cancel the old state's timer, add the new one, queue an effect.
function pingPong() {
  return flow("pingpong", {
    initial: "ping",
    effects: { notify: (_args: { side: string }): void => undefined },
    states: {
      ping: {
        enter: ({ effect }) => effect("notify", { side: "ping" }),
        after: { "1h": "pong" },
        on: { hit: "pong" },
      },
      pong: {
        enter: ({ effect }) => effect("notify", { side: "pong" }),
        after: { "1h": "ping" },
        on: { hit: "ping" },
      },
    },
  });
}

beforeAll(async () => {
  _resetFlowRegistry();
  dir = await mkdtemp(join(tmpdir(), "fast-flow-bench-"));
  const db = new Database(join(dir, "flows.db"), { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
  store = createSqliteFlowStore(db);
  engine = createFlowEngine({ store });
  const definition = pingPong();
  for (let i = 0; i < RUNS; i++) {
    await engine.start(definition, {}, { key: { visitor: `v${i}` } });
  }
});

afterAll(async () => {
  store.close();
  await rm(dir, { recursive: true, force: true });
});

describe("flow step speed on file SQLite", () => {
  it(`a full step: median under ${STEP_CEILING_MS} ms`, async () => {
    const definition = pingPong();
    await timeEach(50, (i) => engine.send(definition, { visitor: `v${i}` }, "hit"));
    const step = await timeEach(SAMPLES, (i) =>
      engine.send(definition, { visitor: `v${i % RUNS}` }, "hit", undefined, {
        eventId: `step-${i}`,
      }),
    );
    expect(step).toBeLessThan(STEP_CEILING_MS);
  });

  it(`a duplicate event: median under ${READ_CEILING_MS} ms`, async () => {
    const definition = pingPong();
    await engine.send(definition, { visitor: "v1" }, "hit", undefined, { eventId: "dup" });
    const duplicate = await timeEach(SAMPLES, () =>
      engine.send(definition, { visitor: "v1" }, "hit", undefined, { eventId: "dup" }),
    );
    expect(duplicate).toBeLessThan(READ_CEILING_MS);
  });

  it(`loading a run: median under ${READ_CEILING_MS} ms`, async () => {
    const definition = pingPong();
    const load = await timeEach(SAMPLES, (i) =>
      engine.find(definition, { visitor: `v${i % RUNS}` }),
    );
    expect(load).toBeLessThan(READ_CEILING_MS);
  });
});
