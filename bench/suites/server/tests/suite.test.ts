import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LIKE_FOR_LIKE } from "../../../harness/src/against";
import { createLoadGuard } from "../../../harness/src/load";
import type { MeasuredScenario, Scenario } from "../../../harness/src/runner";
import { ECHO_BODY, expectedSsrBody } from "../apps/shared/page";
import { connectionLevels, createServerSuite, QUICK_SECONDS } from "../src/index";
import {
  DEFAULTS_OFF_SECURITY,
  defaultsOffConfig,
  SERVER_TARGETS,
  type ServerTarget,
} from "../src/servers";

const fixtures = join(import.meta.dir, "fixtures");

function fixtureTarget(id: string, script: string): ServerTarget {
  return {
    id,
    framework: { name: id, version: "1.0.0" },
    runtime: { name: "bun", version: Bun.version },
    cwd: fixtures,
    command: () => [process.execPath, script],
  };
}

// A fixed reading, so the suite's own tests neither wait on nor depend on the machine.
function quietGuard(load = 1): (log: (line: string) => void) => ReturnType<typeof createLoadGuard> {
  return (log) =>
    createLoadGuard({ log, threshold: 5, cores: 10, cooldownMs: 0, readLoad: () => load });
}

function measured(scenario: Scenario | undefined): MeasuredScenario {
  if (scenario === undefined || !("run" in scenario)) throw new Error("not a measured scenario");
  return scenario;
}

// ---------------------------------------------------------------------------
// Task 3: the server suite's scenarios, exclusion and machine load
// ---------------------------------------------------------------------------

describe("server suite: scenarios", () => {
  it("drives 50 and 200 connections; 1000 only when asked, on a machine with a raised backlog", () => {
    expect(connectionLevels({})).toEqual([50, 200]);
    expect(connectionLevels({ with1000: true })).toEqual([50, 200, 1000]);
    expect(connectionLevels({ quick: true, with1000: true })).toEqual([50]);
  });

  it("records the levels it drove in the result", async () => {
    const suite = createServerSuite({ loadGuard: quietGuard(), targets: [] });
    await suite.scenarios({ only: [], runtime: null, log: () => {} });
    expect(suite.conditions?.().environment).toMatchObject({ connections: "50,200" });
  });

  it("a broken implementation fails conformance and is excluded with a message", async () => {
    const lines: string[] = [];
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [
        fixtureTarget("good", "good-server.ts"),
        fixtureTarget("broken", "broken-server.ts"),
      ],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      log: (line) => lines.push(line),
    });
    expect(new Set(scenarios.map((scenario) => scenario.framework.name))).toEqual(
      new Set(["good"]),
    );
    expect(lines.join("\n")).toMatch(
      /broken: fails conformance, excluded[^\n]*\n\s+json: body differs/,
    );
    expect(suite.conditions?.().excluded).toEqual(["broken: fails conformance"]);
  }, 60_000);

  it("interleaves frameworks per route and level, so drift during the run hits all of them", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("one", "good-server.ts"), fixtureTarget("two", "good-server.ts")],
    });
    const scenarios = await suite.scenarios({ only: [], runtime: null, log: () => {} });
    expect(
      scenarios.slice(0, 4).map((scenario) => `${scenario.name} ${scenario.framework.name}`),
    ).toEqual(["plaintext/c=50 one", "plaintext/c=50 two", "json/c=50 one", "json/c=50 two"]);
    expect(scenarios).toHaveLength(14);
    const first = measured(scenarios[0]);
    expect(Object.keys(first.metrics)).toEqual(["rps", "bytes", "p50", "p99", "errorRate"]);
    expect(first.metrics.bytes).toEqual({ unit: "B", better: "lower" });
    expect(first.metrics.rps?.better).toBe("higher");
    expect(first.iterations).toBe(3);
    expect(suite.conditions?.()).toMatchObject({ mode: "quick" });
  }, 60_000);

  it("--only skips the frameworks it does not name, before starting them", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("one", "good-server.ts"), fixtureTarget("two", "no-such-server.ts")],
    });
    const scenarios = await suite.scenarios({ only: ["one"], runtime: null, log: () => {} });
    expect(new Set(scenarios.map((scenario) => scenario.framework.name))).toEqual(new Set(["one"]));
  }, 60_000);

  it("an opt-in target runs only when --only names it", async () => {
    const optIn: ServerTarget = { ...fixtureTarget("two", "good-server.ts"), optIn: true };
    const targets = [fixtureTarget("one", "good-server.ts"), optIn];
    const names = async (only: string[]): Promise<Set<string>> => {
      const suite = createServerSuite({ quick: true, loadGuard: quietGuard(), targets });
      const scenarios = await suite.scenarios({ only, runtime: null, log: () => {} });
      return new Set(scenarios.map((scenario) => scenario.framework.name));
    };
    expect(await names([])).toEqual(new Set(["one"]));
    expect(await names(["one", "two"])).toEqual(new Set(["one", "two"]));
  }, 60_000);

  it("--routes and --connections keep only the named routes and levels", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("one", "good-server.ts")],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      routes: ["ssr", "json"],
      connections: [200],
      log: () => {},
    });
    expect(scenarios.map((scenario) => scenario.name)).toEqual(["json/c=200", "ssr/c=200"]);
    expect(suite.conditions?.().environment).toMatchObject({ connections: "200" });
  }, 60_000);

  it("--routes with an unknown name: throws, listing the known ones", async () => {
    const suite = createServerSuite({ loadGuard: quietGuard(), targets: [] });
    await expect(
      suite.scenarios({ only: [], runtime: null, routes: ["nope"], log: () => {} }),
    ).rejects.toThrow(/unknown route\(s\) nope; known: plaintext, json/);
  });

  it("--no-batteries drops the batteries targets before starting them", async () => {
    const batteries: ServerTarget = {
      ...fixtureTarget("two", "no-such-server.ts"),
      batteries: true,
    };
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("one", "good-server.ts"), batteries],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      batteries: false,
      log: () => {},
    });
    expect(new Set(scenarios.map((scenario) => scenario.framework.name))).toEqual(new Set(["one"]));
  }, 60_000);

  it("--duration sets the window and marks the run as an override, never a baseline", async () => {
    const suite = createServerSuite({ loadGuard: quietGuard(), targets: [] });
    await suite.scenarios({ only: [], runtime: null, durationSeconds: 60, log: () => {} });
    expect(suite.conditions?.()).toMatchObject({
      environment: { "load-duration": "60s" },
      overrides: { duration: "60s" },
    });
    const plain = createServerSuite({ loadGuard: quietGuard(), targets: [] });
    await plain.scenarios({ only: [], runtime: null, log: () => {} });
    expect(plain.conditions?.().overrides).toEqual({});
  });

  it("each scenario starts its server alone between two load readings, and stops it after", async () => {
    const lines: string[] = [];
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("one", "good-server.ts")],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      log: (line) => lines.push(line),
    });
    expect(lines.join("\n")).toMatch(/load guard: .*at most 5\.00/);
    const scenario = measured(scenarios.find((candidate) => candidate.name === "post-json/c=50"));
    lines.length = 0;
    await scenario.setup?.();
    try {
      const sample = await scenario.run();
      expect(sample.rps).toBeGreaterThan(0);
      expect(sample.errorRate).toBe(0);
      expect(sample.bytes).toBe(JSON.stringify(ECHO_BODY).length);
    } finally {
      await scenario.teardown?.();
    }
    expect(lines).toEqual([
      "  one post-json/c=50: load 1.00 before",
      "  one post-json/c=50: load 1.00 after",
    ]);
    expect(suite.conditions?.()).toMatchObject({
      load: { threshold: 5, records: [{ label: "one post-json/c=50", before: 1, after: 1 }] },
      invalid: [],
    });
  }, 60_000);

  it("a full-stack target: passes with its own document, says so, and /ssr's bytes show the extra", async () => {
    const lines: string[] = [];
    const fullStack: ServerTarget = {
      ...fixtureTarget("full", "full-stack-server.ts"),
      conformance: "full-stack",
    };
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fullStack, { ...fixtureTarget("exact", "full-stack-server.ts") }],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      routes: ["ssr"],
      log: (line) => lines.push(line),
    });
    expect(scenarios.map((scenario) => `${scenario.name} ${scenario.framework.name}`)).toEqual([
      "ssr/c=50 full",
    ]);
    expect(lines.join("\n")).toMatch(
      /full: full-stack conformance, \/ssr checked for the rendered list/,
    );
    expect(lines.join("\n")).toMatch(
      /exact: fails conformance, excluded[^\n]*\n\s+ssr: body differs/,
    );
    const scenario = measured(scenarios[0]);
    await scenario.setup?.();
    try {
      const sample = await scenario.run();
      expect(sample.errorRate).toBe(0);
      expect(sample.bytes).toBeGreaterThan(0);
      expect(sample.bytes).not.toBe(expectedSsrBody().length);
    } finally {
      await scenario.teardown?.();
    }
  }, 60_000);

  it("a busy machine: the run is marked invalid, naming the framework's run", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(8),
      targets: [fixtureTarget("one", "good-server.ts")],
    });
    const scenarios = await suite.scenarios({ only: [], runtime: null, log: () => {} });
    const scenario = measured(scenarios[0]);
    await scenario.setup?.();
    await scenario.teardown?.();
    expect(suite.conditions?.().invalid).toEqual([
      "one plaintext/c=50: load 8.00 before the run, above 5.00",
      "one plaintext/c=50: load 8.00 after the run, above 5.00",
    ]);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// WebSocket scenarios: ws-echo and ws-broadcast, on the targets that serve them
// ---------------------------------------------------------------------------

describe("server suite: WebSocket scenarios", () => {
  function socketTarget(id: string, ...args: string[]): ServerTarget {
    const target = fixtureTarget(id, "good-server.ts");
    return {
      ...target,
      sockets: true,
      command: () => [process.execPath, "good-server.ts", ...args],
    };
  }

  it("generates ws-echo and ws-broadcast only for ws-capable targets; the others keep every HTTP route", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("plain", "good-server.ts"), socketTarget("sock")],
    });
    const scenarios = await suite.scenarios({ only: [], runtime: null, log: () => {} });
    const of = (id: string): string[] =>
      scenarios.filter((scenario) => scenario.framework.name === id).map((s) => s.name);
    expect(of("plain")).toHaveLength(7);
    expect(of("plain").some((name) => name.startsWith("ws-"))).toBe(false);
    expect(of("sock").filter((name) => name.startsWith("ws-"))).toEqual([
      "ws-echo/c=50",
      "ws-broadcast/c=100",
    ]);
    const echo = measured(scenarios.find((scenario) => scenario.name === "ws-echo/c=50"));
    expect(echo.metrics.rps).toMatchObject({ unit: "msg/s", better: "higher" });
    expect(Object.keys(echo.metrics)).toEqual(["rps", "p50", "p99", "errorRate"]);
  }, 60_000);

  it("--routes ws-echo selects only it, at each connection level", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [fixtureTarget("plain", "good-server.ts"), socketTarget("sock")],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      routes: ["ws-echo"],
      connections: [50, 200],
      log: () => {},
    });
    expect(scenarios.map((scenario) => `${scenario.name} ${scenario.framework.name}`)).toEqual([
      "ws-echo/c=50 sock",
      "ws-echo/c=200 sock",
    ]);
  }, 60_000);

  it("ws-broadcast is one room of 100 clients, whatever the connection levels", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [socketTarget("sock")],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      routes: ["ws-broadcast"],
      connections: [50, 200],
      log: () => {},
    });
    expect(scenarios.map((scenario) => scenario.name)).toEqual(["ws-broadcast/c=100"]);
  }, 60_000);

  it("a target failing WebSocket conformance: excluded from the ws scenarios with a message, kept for HTTP", async () => {
    const lines: string[] = [];
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [socketTarget("sock"), socketTarget("wrong", "--broken-ws")],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      log: (line) => lines.push(line),
    });
    const wrong = scenarios.filter((scenario) => scenario.framework.name === "wrong");
    expect(wrong).toHaveLength(7);
    expect(wrong.some((scenario) => scenario.name.startsWith("ws-"))).toBe(false);
    expect(lines.join("\n")).toMatch(
      /wrong: fails WebSocket conformance, excluded from the ws scenarios\n\s+ws-echo: /,
    );
    expect(lines.join("\n")).not.toMatch(/sock: fails/);
  }, 60_000);

  it("a ws-echo scenario measures round trips with no errors", async () => {
    const suite = createServerSuite({
      quick: true,
      loadGuard: quietGuard(),
      targets: [socketTarget("sock")],
    });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      routes: ["ws-echo"],
      log: () => {},
    });
    const scenario = measured(scenarios[0]);
    await scenario.setup?.();
    try {
      const sample = await scenario.run();
      expect(sample.rps).toBeGreaterThan(0);
      expect(sample.p99).toBeGreaterThanOrEqual(sample.p50 ?? 0);
      expect(sample.errorRate).toBe(0);
    } finally {
      await scenario.teardown?.();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// PRD-153 task 1: --quick and --against from the command line
// ---------------------------------------------------------------------------

describe("server suite: --quick and --against", () => {
  it("--quick: 50 connections only, short runs, recorded as quick mode and still a quick baseline", async () => {
    const suite = createServerSuite({ loadGuard: quietGuard(), targets: [] });
    await suite.scenarios({ only: [], runtime: null, quick: true, log: () => {} });
    expect(suite.conditions?.()).toMatchObject({
      mode: "quick",
      overrides: {},
      environment: { connections: "50", "load-duration": `${QUICK_SECONDS}s` },
    });
    expect(QUICK_SECONDS).toBeLessThan(5);
  });

  it("--against: leaves the WebSocket routes out unless --routes names them", async () => {
    const sock: ServerTarget = {
      ...fixtureTarget("sock", "good-server.ts"),
      sockets: true,
    };
    const suite = createServerSuite({ quick: true, loadGuard: quietGuard(), targets: [sock] });
    const scenarios = await suite.scenarios({
      only: [],
      runtime: null,
      against: "elysia",
      log: () => {},
    });
    expect(scenarios.some((scenario) => scenario.name.startsWith("ws-"))).toBe(false);
    expect(scenarios).toHaveLength(7);
    const named = await suite.scenarios({
      only: [],
      runtime: null,
      against: "elysia",
      routes: ["ws-echo"],
      log: () => {},
    });
    expect(named.map((scenario) => scenario.name)).toEqual(["ws-echo/c=50"]);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// PRD-153 task 5: the like-for-like targets
// ---------------------------------------------------------------------------

describe("server targets: the like-for-like row", () => {
  it("the Fast apps with security defaults off, opt-in, under their own framework name", () => {
    const alike = SERVER_TARGETS.filter((target) => target.framework.name === LIKE_FOR_LIKE);
    expect(alike.map((target) => [target.id, target.batteries === true, target.optIn])).toEqual([
      ["fast-defaults-off", false, true],
      ["fast-batteries-defaults-off", true, true],
    ]);
    expect(DEFAULTS_OFF_SECURITY).toEqual({
      headers: false,
      csp: false,
      csrf: false,
      bodyLimit: false,
    });
  });

  it("its config is the app's own with the security switches off, and nothing else", async () => {
    const root = mkdtempSync(join(tmpdir(), "fast-defaults-off-"));
    try {
      mkdirSync(join(root, "app"));
      mkdirSync(join(root, "app-defaults-off"));
      writeFileSync(
        join(root, "app", "fast.config.ts"),
        `export default { validation: "optional", security: { hideErrors: false, csp: { scriptSrc: ["x"] } } };\n`,
      );
      writeFileSync(join(root, "app-defaults-off", "fast.config.ts"), defaultsOffConfig("app"));
      const loaded = (await import(join(root, "app-defaults-off", "fast.config.ts"))) as {
        default: unknown;
      };
      expect(loaded.default).toEqual({
        validation: "optional",
        security: { hideErrors: false, ...DEFAULTS_OFF_SECURITY },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
