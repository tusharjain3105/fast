import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expectedSsrMarkup } from "../apps/shared/page";
import {
  ABLATIONS,
  applyEdits,
  combinedAblation,
  configSource,
  GROUPS,
  type SourceEdit,
} from "../ledger/ablations";
import {
  iqr,
  median,
  microsPerRequest,
  pairedSaving,
  parseCpuTime,
  parsePsRows,
  roundOrder,
  treeCpuSeconds,
} from "../ledger/cpu";
import { renderItems } from "../ledger/floor";
import { pathOf } from "../ledger/floor-batteries";
import {
  ablationFor,
  BEFORE_ID,
  BUDGET_TOLERANCE,
  budgetFrom,
  buildIdFor,
  checkBudget,
  formatBudget,
  guardExitCode,
  guardFailed,
  LEDGER_ROUTES,
  type LedgerRow,
  ledgerTable,
  mergeBudget,
  planRoutes,
  summarize,
  targetIdsFor,
} from "../ledger/ledger";
import { hotFunctions, parseDuration, perRequest } from "../ledger/profile";
import {
  BARE_PROFILE,
  BATTERIES_PROFILE,
  checkConformance,
  type ConformanceProfile,
} from "../src/conformance";

const repo = join(import.meta.dir, "..", "..", "..", "..");

// ---------------------------------------------------------------------------
// Task 2: server CPU per request from ps
// ---------------------------------------------------------------------------

describe("ledger cpu: reading ps", () => {
  it("reads M:SS.ss, H:MM:SS and D-HH:MM:SS as seconds", () => {
    expect(parseCpuTime("0:01.25")).toBeCloseTo(1.25, 10);
    expect(parseCpuTime("164:45.24")).toBeCloseTo(164 * 60 + 45.24, 10);
    expect(parseCpuTime("1:02:03")).toBe(3723);
    expect(parseCpuTime("2-01:00:00")).toBe(2 * 86_400 + 3600);
  });

  it("refuses text that is not a time", () => {
    expect(() => parseCpuTime("abc")).toThrow("Not a ps time");
  });

  it("sums a process and every descendant, and nothing else", () => {
    const rows = parsePsRows(
      [
        "  10     1   0:01.00",
        "  11    10   0:00.50",
        "  12    11   0:00.25",
        "  13     1   9:00.00",
        "",
      ].join("\n"),
    );
    expect(rows).toHaveLength(4);
    expect(treeCpuSeconds(rows, 10)).toBeCloseTo(1.75, 10);
    expect(treeCpuSeconds(rows, 12)).toBeCloseTo(0.25, 10);
  });

  it("turns two readings into microseconds per request", () => {
    expect(microsPerRequest(1, 2.5, 100_000)).toBeCloseTo(15, 10);
    expect(() => microsPerRequest(0, 1, 0)).toThrow("positive");
  });
});

describe("ledger cpu: statistics", () => {
  it("takes the median of odd and even counts, NaN of none", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it("takes the interquartile range, 0 for one sample", () => {
    expect(iqr([1, 2, 3, 4, 5, 6, 7, 8])).toBe(4);
    expect(iqr([5])).toBe(0);
  });

  it("pairs savings by round, so drift shared by a round cancels", () => {
    // The machine slowed by 4 us over the run; the stage saved 1 us in every round.
    expect(pairedSaving([10, 12, 14], [9, 11, 13])).toBe(1);
    // A difference of medians would agree here, but not with an outlier round.
    expect(pairedSaving([10, 12, 30], [9, 11, 13])).toBe(1);
  });

  it("rotates the order each round so no target always runs first", () => {
    expect(roundOrder(["a", "b", "c"], 0)).toEqual(["a", "b", "c"]);
    expect(roundOrder(["a", "b", "c"], 1)).toEqual(["b", "c", "a"]);
    expect(roundOrder(["a", "b", "c"], 4)).toEqual(["b", "c", "a"]);
    expect(roundOrder([], 3)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: ablations, applied to scratch copies only
// ---------------------------------------------------------------------------

describe("ledger ablations: edits", () => {
  const edit: SourceEdit = { file: "x.ts", find: "b()", replace: "c()" };

  it("replaces an anchor that occurs once", () => {
    expect(applyEdits("a(); b(); d();", [edit])).toBe("a(); c(); d();");
  });

  it("refuses an anchor that is missing or occurs twice", () => {
    expect(() => applyEdits("a();", [edit])).toThrow("anchor not found");
    expect(() => applyEdits("b(); b();", [edit])).toThrow("more than once");
  });

  it("finds every ablation's anchors exactly once in the current sources", () => {
    for (const ablation of ABLATIONS) {
      for (const each of ablation.edits ?? []) {
        const source = readFileSync(join(repo, each.file), "utf8");
        expect(() => applyEdits(source, [each])).not.toThrow();
      }
    }
  });

  it("applies every ablation of an app together, in order", () => {
    for (const app of ["bare", "batteries"] as const) {
      const combined = combinedAblation(app);
      const files = new Set((combined.edits ?? []).map((each) => each.file));
      for (const file of files) {
        const edits = (combined.edits ?? []).filter((each) => each.file === file);
        expect(() => applyEdits(readFileSync(join(repo, file), "utf8"), edits)).not.toThrow();
      }
      expect(combined.removes).not.toContain("aa");
    }
  });

  it("applies each group's edits together, and splits all into pipeline and defaults", () => {
    for (const group of GROUPS) {
      const files = new Set((group.edits ?? []).map((each) => each.file));
      for (const file of files) {
        const edits = (group.edits ?? []).filter((each) => each.file === file);
        expect(() => applyEdits(readFileSync(join(repo, file), "utf8"), edits)).not.toThrow();
      }
    }
    expect(GROUPS.map((group) => group.id)).toEqual(["pipeline", "pipeline-body", "defaults"]);
    expect(GROUPS[2]?.config).toEqual({
      server: { compression: false },
      security: { headers: false, csp: false, csrf: false, bodyLimit: false },
    });
  });

  it("merges an ablation's config one level deep over the app's own", () => {
    const base = { validation: "optional", security: { csrf: true } };
    const merged = configSource(base, {
      security: { headers: false },
      server: { compression: false },
    });
    const json = merged.slice(merged.indexOf("export default ") + 15, merged.lastIndexOf(";"));
    expect(JSON.parse(json)).toEqual({
      validation: "optional",
      security: { csrf: true, headers: false },
      server: { compression: false },
    });
  });

  it("combines the config switches of every ablation for an app", () => {
    expect(combinedAblation("bare").config).toEqual({
      server: { compression: false },
      security: { headers: false, csp: false, csrf: false, bodyLimit: false },
    });
  });
});

describe("ledger routes", () => {
  it("covers every bare and batteries route of the server suite", () => {
    expect(LEDGER_ROUTES.map((route) => route.name)).toEqual([
      "plaintext",
      "json",
      "params",
      "post-json",
      "ssr",
      "batteries-plaintext",
      "batteries-json",
      "batteries-params",
      "batteries-post-json",
      "batteries-ssr",
      "batteries-me",
    ]);
  });

  it("measures only ablations that exist and apply to the route's app", () => {
    for (const route of LEDGER_ROUTES) {
      expect(route.variants).toContain("aa");
      expect(route.variants).toContain("all");
      for (const variant of route.variants) {
        const ablation = ablationFor(buildIdFor(variant, route.app));
        expect(ablation.apps).toContain(route.app);
      }
    }
  });

  it("names the combined build per app", () => {
    expect(buildIdFor("all", "bare")).toBe("all-bare");
    expect(buildIdFor("no-csp", "batteries")).toBe("no-csp");
    expect(ablationFor("all-batteries").removes).toContain("direct-chain");
    expect(() => ablationFor("nope")).toThrow("Unknown ablation");
  });

  it("names the before build by its ref, for both apps, and needs one", () => {
    const before = ablationFor("before", "main");
    expect(before.ref).toBe("main");
    expect(before.apps).toEqual(["bare", "batteries"]);
    expect(before.edits).toBeUndefined();
    expect(() => ablationFor("before")).toThrow("--before");
  });
});

describe("ledger summary", () => {
  const samples = {
    json: {
      fast: [15, 15.2, 15.4],
      elysia: [13, 13.1, 13.2],
      "elysia-secure": [14.7, 14.8, 14.9],
      floor: [10, 10, 10.1],
      "fast@aa": [15.1, 15.1, 15.3],
      "fast@no-headers": [14.5, 14.7, 14.9],
      "fast@no-request-scope": [14.8, 15, 15.2],
      "fast@all": [14.3, 14.5, 14.7],
    },
  };

  it("gives each route its floor, Elysia, Fast, gap and paired savings", () => {
    const [row] = summarize(samples);
    expect(row?.route).toBe("json");
    expect(row?.floor).toBe(10);
    expect(row?.elysia).toBe(13.1);
    expect(row?.fast).toBe(15.2);
    expect(row?.gap).toBeCloseTo(2.1, 10);
    expect(row?.savings["no-headers"]).toBeCloseTo(0.5, 10);
    expect(row?.savings.aa).toBeCloseTo(0.1, 10);
    // The single stages only: neither the A/A copy nor the combined build.
    expect(row?.sumOfStages).toBeCloseTo(0.7, 10);
    expect(row?.savings.all).toBeCloseTo(0.7, 10);
    expect(row?.spread).toBeCloseTo(0.4, 10);
  });

  it("gives the before build its paired column, outside the sum of stages", () => {
    const [row] = summarize({
      json: { ...samples.json, [`fast@${BEFORE_ID}`]: [16, 16.2, 16.4] },
    });
    expect(row?.savings[BEFORE_ID]).toBeCloseTo(-1, 10);
    expect(row?.sumOfStages).toBeCloseTo(0.7, 10);
  });

  it("prints one row per route with a column per ablation", () => {
    const table = ledgerTable(summarize(samples));
    const lines = table.split("\n");
    expect(lines[0]).toBe(
      "| Route | floor | Elysia | Elysia-secure | Fast | gap | gap-secure | aa | no-headers | no-request-scope | all | sum | spread |",
    );
    expect(lines[2]).toBe(
      "| json | 10.00 | 13.10 | 14.80 | 15.20 | 2.10 | 0.40 | 0.10 | 0.50 | 0.20 | 0.70 | 0.70 | 0.40 |",
    );
  });
});

// ---------------------------------------------------------------------------
// Task 2: the floor serves the bench's bytes
// ---------------------------------------------------------------------------

describe("ledger floor", () => {
  it("renders the page's list as the bench expects it", () => {
    expect(renderItems()).toBe(expectedSsrMarkup());
  });

  it("reads the path of an absolute URL without its query", () => {
    expect(pathOf("http://127.0.0.1:3000/users/42?x=1")).toBe("/users/42");
    expect(pathOf("http://127.0.0.1:3000/me")).toBe("/me");
    expect(pathOf("http://127.0.0.1:3000")).toBe("/");
  });

  const servers: Bun.Subprocess[] = [];
  const ports = { bare: 42091, batteries: 42092 };

  beforeAll(async () => {
    for (const [file, port] of [
      ["floor.ts", ports.bare],
      ["floor-batteries.ts", ports.batteries],
    ] as const) {
      servers.push(
        Bun.spawn([process.execPath, join(import.meta.dir, "..", "ledger", file)], {
          env: { ...process.env, PORT: String(port) },
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          await fetch(`http://127.0.0.1:${port}/plaintext`);
          break;
        } catch {
          await Bun.sleep(50);
        }
      }
    }
  });

  afterAll(() => {
    for (const server of servers) server.kill();
  });

  it("conforms on the five bare routes", async () => {
    const profile: ConformanceProfile = {
      routes: BARE_PROFILE.routes.filter((route) => !route.name.startsWith("static-")),
    };
    expect(await checkConformance(`http://127.0.0.1:${ports.bare}`, profile)).toEqual([]);
  });

  it("conforms on every batteries route and edge", async () => {
    expect(
      await checkConformance(`http://127.0.0.1:${ports.batteries}`, BATTERIES_PROFILE),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: the profile pass
// ---------------------------------------------------------------------------

describe("ledger profile", () => {
  it("reads the profile's durations as seconds", () => {
    expect(parseDuration("2.78s")).toBeCloseTo(2.78, 10);
    expect(parseDuration("384.8ms")).toBeCloseTo(0.3848, 10);
    expect(parseDuration("56us")).toBeCloseTo(0.000056, 10);
    expect(() => parseDuration("soon")).toThrow("Not a duration");
  });

  const markdown = [
    "# CPU Profile",
    "## Hot Functions (Self Time)",
    "",
    "| Self% | Self | Total% | Total | Function | Location |",
    "|------:|-----:|-------:|------:|----------|----------|",
    "| 30.1% | 2.78s | 30.1% | 2.78s | `Response` | `[native code]` |",
    "| 4.1% | 384.8ms | 4.1% | 384.8ms | `ownJson` | `/x/index.ts:5184` |",
    "| 0.1% | 10.0ms | 0.1% | 10.0ms | `tiny` | `/x/a.ts:1` |",
    "",
    "## Call Tree (Total Time)",
    "| 50.0% | 9.00s | 9.00s | `notHot` | `/x/b.ts:2` |",
  ].join("\n");

  it("reads only the self-time table", () => {
    expect(hotFunctions(markdown).map((each) => each.name)).toEqual([
      "Response",
      "ownJson",
      "tiny",
    ]);
  });

  it("keeps functions at or above the threshold per request, largest first", () => {
    const rows = perRequest(hotFunctions(markdown), 1_000_000, 0.3);
    expect(rows.map((row) => row.name)).toEqual(["Response", "ownJson"]);
    expect(rows[1]?.micros).toBeCloseTo(0.3848, 10);
  });
});

// ---------------------------------------------------------------------------
// PRD-153 task 5: the CPU guard against a per-route budget
// ---------------------------------------------------------------------------

function row(route: string, fast: number, elysia: number): LedgerRow {
  return {
    route,
    floor: 0,
    elysia,
    elysiaSecure: elysia,
    fast,
    gap: fast - elysia,
    gapSecure: fast - elysia,
    savings: {},
    sumOfStages: 0,
    spread: 0,
  };
}

describe("ledger guard: CPU per request against the budget", () => {
  it("records each route's Fast over Elysia ratio, rounded to three places", () => {
    expect(budgetFrom([row("json", 14.6, 13.2), row("ssr", 33.9, 32)])).toEqual({
      json: 1.106,
      ssr: 1.059,
    });
  });

  it("writes the measured routes into the budget and keeps every other route's", () => {
    expect(
      mergeBudget({ json: 1.2, ssr: 1.05 }, [row("json", 11, 10), row("params", 12, 10)]),
    ).toEqual({ json: 1.1, ssr: 1.05, params: 1.2 });
  });

  it("passes within 5% of the budget and fails beyond it", () => {
    expect(BUDGET_TOLERANCE).toBe(0.05);
    const budget = { json: 1.1, params: 1.2 };
    // json: 1.1 * 1.05 = 1.155 is the limit; params: 1.26.
    const checks = checkBudget([row("json", 11.5, 10), row("params", 12.7, 10)], budget);
    expect(checks.map((check) => check.status)).toEqual(["ok", "over"]);
    expect(checks[0]?.limit).toBeCloseTo(1.155, 10);
    expect(guardFailed(checks)).toBe(true);
    expect(guardFailed(checkBudget([row("json", 11.55, 10)], budget))).toBe(false);
  });

  it("a route with no budget is reported, not failed; one not measured fails", () => {
    const unbudgeted = checkBudget([row("me", 12, 10)], {});
    expect(unbudgeted[0]?.status).toBe("unbudgeted");
    expect(guardFailed(unbudgeted)).toBe(false);
    const unmeasured = checkBudget([row("json", 12, Number.NaN)], { json: 1 });
    expect(unmeasured[0]?.status).toBe("unmeasured");
    expect(guardFailed(unmeasured)).toBe(true);
    expect(guardFailed([])).toBe(true);
  });

  it("prints one line per route and a verdict naming every failing route", () => {
    const lines = formatBudget(
      checkBudget([row("json", 12, 10), row("params", 11, 10), row("ssr", 12, Number.NaN)], {
        json: 1.1,
        params: 1.1,
        ssr: 1,
      }),
    );
    expect(lines[0]).toContain("more than 5%");
    expect(lines[1]).toMatch(/json\s+1\.200\s+budget 1\.100\s+OVER/);
    expect(lines[2]).toMatch(/params\s+1\.100\s+budget 1\.100\s+ok/);
    expect(lines.at(-1)).toBe("  FAIL: json over budget, ssr not measured");
    expect(formatBudget(checkBudget([row("json", 11, 10)], { json: 1.1 })).at(-1)).toBe("  pass");
    expect(formatBudget([]).at(-1)).toBe("  FAIL: no route measured");
  });

  it("exits 1 on a route over budget or not measured, 0 otherwise", () => {
    const budget = { json: 1.1, params: 1.2 };
    expect(guardExitCode(checkBudget([row("json", 11.5, 10)], budget))).toBe(0);
    expect(guardExitCode(checkBudget([row("json", 11.6, 10)], budget))).toBe(1);
    expect(guardExitCode(checkBudget([row("me", 50, 10)], budget))).toBe(0);
    expect(guardExitCode(checkBudget([row("params", 12, Number.NaN)], budget))).toBe(1);
    expect(guardExitCode([])).toBe(1);
  });

  it("measures the base build on every route, or on the routes named, and nothing else", () => {
    const all = planRoutes({ routes: "", variants: "", guard: true });
    expect(all.map((route) => route.name)).toEqual(LEDGER_ROUTES.map((route) => route.name));
    for (const route of all) expect(route.variants).toEqual([]);
    const some = planRoutes({ routes: "params,json", variants: "", guard: true });
    expect(some.map((route) => route.name)).toEqual(["json", "params"]);
    expect(() => planRoutes({ routes: "json,nope", variants: "", guard: true })).toThrow(
      "Unknown routes: nope",
    );
  });

  it("refuses ablations or a before build with the guard", () => {
    expect(() => planRoutes({ routes: "", variants: "aa", guard: true })).toThrow("--guard");
    expect(() => planRoutes({ routes: "", variants: "", before: "main", guard: true })).toThrow(
      "--guard",
    );
  });

  it("drives only Fast and Elysia in a guard run, every target otherwise", () => {
    const [json] = planRoutes({ routes: "json", variants: "", guard: false });
    if (json === undefined) throw new Error("json route missing");
    expect([...targetIdsFor(json, true)].sort()).toEqual(["elysia", "fast"]);
    expect([...targetIdsFor(json, false)]).toEqual(
      expect.arrayContaining(["fast", "floor", "elysia", "elysia-secure", "fast@aa"]),
    );
  });

  it("exits non-zero from the command line before measuring anything it cannot", () => {
    const script = join(repo, "bench/suites/server/ledger/ledger.ts");
    const run = Bun.spawnSync([process.execPath, script, "--guard", "--routes", "nope"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(run.exitCode).not.toBe(0);
    expect(run.stderr.toString()).toContain("Unknown routes: nope");
  });

  it("runs by hand as `bun run bench:guard` from the repository root", () => {
    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["bench:guard"]).toBe("bun bench/suites/server/ledger/ledger.ts --guard");
  });

  it("the committed budget names every ledger route with a positive ratio", () => {
    const budget = JSON.parse(
      readFileSync(join(repo, "bench/suites/server/ledger/budget.json"), "utf8"),
    ) as Record<string, number>;
    expect(Object.keys(budget).sort()).toEqual(LEDGER_ROUTES.map((route) => route.name).sort());
    for (const ratio of Object.values(budget)) expect(ratio).toBeGreaterThan(0);
  });
});
