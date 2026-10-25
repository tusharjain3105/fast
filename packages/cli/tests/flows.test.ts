import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { findFlowFiles, flowsEnabled } from "../src/flows";

// PRD-149 task 3: fast dev and fast start find flows/**/*.flow.ts, start the runner only
// when there is one, and a timer due while the server was down fires on the next start.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let dir: string;

function write(rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-flows-")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: discovery and the off switch
// ---------------------------------------------------------------------------

describe("findFlowFiles(): discovery", () => {
  it("finds *.flow.ts at any depth under flows/, sorted", () => {
    write("flows/login.flow.ts", "");
    write("flows/billing/deep/order.flow.ts", "");
    write("flows/helpers.ts", "");
    write("flows/notes.flow.md", "");
    write("routes/inline.flow.ts", "");
    write("flows/node_modules/pkg/x.flow.ts", "");
    expect(findFlowFiles(dir)).toEqual([
      join(dir, "flows/billing/deep/order.flow.ts"),
      join(dir, "flows/login.flow.ts"),
    ]);
  });

  it("no flows/ folder: nothing", () => {
    expect(findFlowFiles(dir)).toEqual([]);
  });
});

describe("flowsEnabled(): the off switch", () => {
  it("on unless fast.config.ts says flows: false", () => {
    expect(flowsEnabled(undefined)).toBe(true);
    expect(flowsEnabled({})).toBe(true);
    expect(flowsEnabled({ flows: true })).toBe(true);
    expect(flowsEnabled({ flows: false })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: the runner in fast dev and fast start
// ---------------------------------------------------------------------------

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<number>;
}

async function serve(command: "dev" | "start"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = Promise.all(
    [proc.stdout, proc.stderr].map(async (stream) => {
      for await (const chunk of stream) out += decoder.decode(chunk);
    }),
  );
  const stop = async (): Promise<number> => {
    proc.kill("SIGTERM");
    const code = await proc.exited;
    await reading;
    return code;
  };
  const deadline = Date.now() + 15_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

function writeApp(files: Record<string, string>): void {
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "flows-app", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write("routes/index.tsx", "export default function Home() { return <p>home</p>; }\n");
  for (const [rel, body] of Object.entries(files)) write(rel, body);
}

// An effect-only timer two seconds after start, writing the run's data to fired.txt.
const REMIND_FLOW =
  `import { appendFileSync } from "node:fs";\n` +
  `import { join } from "node:path";\n` +
  `import { flow } from "@fast/core/flow";\n` +
  `export const remind = flow("remind", {\n` +
  `  per: ({ id }: { id: string }) => id,\n` +
  `  initial: "waiting",\n` +
  `  effects: {\n` +
  `    ping: ({ id }: { id: string }) => appendFileSync(join(process.cwd(), "fired.txt"), id + "\\n"),\n` +
  `  },\n` +
  `  states: { waiting: { after: { "2s": { effect: "ping" } } } },\n` +
  `});\n`;

const START_ROUTE =
  `import { remind } from "../../flows/deep/nested/remind.flow";\n` +
  `export async function GET() {\n` +
  `  const run = await remind.start({ id: "r1" });\n` +
  `  return { id: run.id, state: run.state };\n` +
  `}\n`;

function fired(): string {
  const file = join(dir, "fired.txt");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await Bun.sleep(50);
  }
  return check();
}

describe("fast dev and fast start: the flow runner", () => {
  it("no flows: no runner and no flows database", async () => {
    writeApp({});
    const server = await serve("dev");
    const home = await fetch(`${server.origin}/`);
    expect(home.status).toBe(200);
    await server.stop();
    expect(server.output()).not.toContain("Flows:");
    expect(existsSync(join(dir, ".fast", "flows.db"))).toBe(false);
  });

  it("flows: false in fast.config.ts: flow files are not loaded and no runner starts", async () => {
    writeApp({
      "fast.config.ts": "export default { flows: false };\n",
      "flows/deep/nested/remind.flow.ts": `throw new Error("loaded");\n`,
    });
    const server = await serve("dev");
    await server.stop();
    expect(server.output()).not.toContain("Flows:");
    expect(server.output()).not.toContain("loaded");
    expect(existsSync(join(dir, ".fast", "flows.db"))).toBe(false);
  });

  it("fast dev: a nested flow file is found and its timer fires", async () => {
    writeApp({
      "flows/deep/nested/remind.flow.ts": REMIND_FLOW,
      "routes/api/start.ts": START_ROUTE,
    });
    const server = await serve("dev");
    expect(server.output()).toContain("Flows: 1 flow (remind), runner started");
    const started = await fetch(`${server.origin}/api/start`);
    expect(await started.json()).toMatchObject({ state: "waiting" });
    expect(await waitFor(() => fired() === "r1\n", 6000)).toBe(true);
    await server.stop();
  }, 20_000);

  it("fast start: a timer due while the server was down fires after the restart", async () => {
    writeApp({
      "flows/deep/nested/remind.flow.ts": REMIND_FLOW,
      "routes/api/start.ts": START_ROUTE,
    });
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    expect(built.exitCode).toBe(0);

    const first = await serve("start");
    expect(first.output()).toContain("Flows: 1 flow (remind), runner started");
    const started = await fetch(`${first.origin}/api/start`);
    expect(started.status).toBe(200);
    await first.stop();
    expect(fired()).toBe("");

    await Bun.sleep(2500);
    expect(fired()).toBe("");
    const second = await serve("start");
    expect(await waitFor(() => fired() === "r1\n", 6000)).toBe(true);
    await second.stop();
    expect(fired()).toBe("r1\n");
  }, 40_000);
});
