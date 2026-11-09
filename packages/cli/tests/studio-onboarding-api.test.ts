import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { type RunningStudio, startStudio } from "./helpers/studio";

const FAKE = join(import.meta.dir, "fixtures", "claude-stream", "fake-claude.ts");
const dirs: string[] = [];
let running: RunningStudio | null = null;

function temp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

/** PATH with only a fake claude, bun and the system's folders. */
function fakePath(): string {
  const dir = temp("fast-plan-api-bin-");
  writeFileSync(
    join(dir, "claude"),
    `#!/bin/sh\nexport FAKE_CLAUDE_DELAY_MS=10\nexec "${process.execPath}" "${FAKE}" "$@"\n`,
  );
  chmodSync(join(dir, "claude"), 0o755);
  return [dir, dirname(process.execPath), "/usr/bin", "/bin"].join(":");
}

afterEach(async () => {
  await running?.stop();
  running = null;
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function post(path: string, body: unknown): Promise<Response> {
  if (running === null) throw new Error("no studio");
  return running.get(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface PlanBody {
  plan: { status: string; appName: string | null; revision: number; working: boolean };
  issues: string[];
}

async function plan(): Promise<PlanBody> {
  if (running === null) throw new Error("no studio");
  return (await (await running.get("/api/plan")).json()) as PlanBody;
}

// ---------------------------------------------------------------------------
// PRD-154 step 3: the onboarding API behind Studio's token
// ---------------------------------------------------------------------------

describe("fast studio: onboarding API", () => {
  it("an empty folder starts at the prompt; the page says there is no app", async () => {
    const dir = temp("fast-plan-api-");
    running = await startStudio(dir);
    expect((await plan()).plan.status).toBe("start");
    const page = await (await running.get("/")).text();
    expect(page).toContain('data-app-state="no-app"');
    const refused = await fetch(`${running.origin}/api/plan`);
    expect(refused.status).toBe(401);
  });

  it("describe, plan with the user's claude, answer, then Build it, which writes nothing without a release", async () => {
    const dir = temp("fast-plan-api-");
    // No local release to install from: the build stops before it writes anything.
    running = await startStudio(dir, [], { PATH: fakePath(), FAST_HOME: temp("fast-plan-home-") });
    const started = await post("/api/plan/start", {
      description: "A marketplace for trading collectibles, with live bidding.",
      likeSite: null,
    });
    expect(started.status).toBe(200);
    let body = await plan();
    for (let i = 0; i < 100 && body.plan.status !== "planned"; i++) {
      await Bun.sleep(50);
      body = await plan();
    }
    expect(body.plan.status).toBe("planned");
    expect(body.plan.appName).toBe("Gavel & Relic");
    expect((await post("/api/plan/answer", { question: "fees", later: true })).status).toBe(200);
    const build = (await (await post("/api/plan/build", {})).json()) as {
      ready: boolean;
      message: string;
    };
    expect(build.ready).toBe(true);
    expect(build.message).toContain("building your app on its own branch");
    let state = { phase: "", error: "" as string | null };
    for (let i = 0; i < 100 && state.phase !== "failed"; i++) {
      await Bun.sleep(50);
      state = ((await (await running.get("/api/build")).json()) as { build: typeof state }).build;
    }
    expect(state.phase).toBe("failed");
    expect(state.error).toContain("No local Fast release");
    expect(readdirSync(dir)).toEqual([".fast"]);
  });

  it("Prefer forms, a graph answer and an edit, each validated", async () => {
    running = await startStudio(temp("fast-plan-api-"));
    expect((await post("/api/plan/mode", { mode: "forms" })).status).toBe(200);
    expect((await post("/api/plan/setting", { id: "category", value: "casino" })).status).toBe(400);
    expect((await post("/api/plan/setting", { id: "category", value: "ai" })).status).toBe(200);
    expect(
      (
        await post("/api/plan/edit", {
          kind: "route",
          key: null,
          value: { path: "/chat", kind: "page", surface: "app", purpose: "Chat" },
        })
      ).status,
    ).toBe(200);
    expect((await post("/api/plan/edit", { kind: "table", key: null, value: null })).status).toBe(
      400,
    );
    expect((await plan()).plan.status).toBe("manual");
  });

  it("an attachment is a raw upload up to 6 MB, outside the 1 MB JSON limit", async () => {
    running = await startStudio(temp("fast-plan-api-"));
    const png = new Uint8Array(1_500_000);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ok = await running.get("/api/plan/attachments?name=sketch.png", {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: png,
    });
    expect(ok.status).toBe(200);
    const too = await running.get("/api/plan/attachments?name=big.png", {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: new Uint8Array(7 * 1024 * 1024),
    });
    expect(too.status).toBe(413);
  });

  it("a text attachment is held to 200 KB as it arrives, declared or streamed", async () => {
    running = await startStudio(temp("fast-plan-api-"));
    const declared = await running.get("/api/plan/attachments?name=spec.md", {
      method: "POST",
      headers: { "content-type": "text/markdown" },
      body: new Uint8Array(300 * 1024).fill(97),
    });
    expect(declared.status).toBe(413);
    expect(((await declared.json()) as { error: string }).error).toContain("200 KB");
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 8 * 1024 * 1024) return controller.close();
        sent += 64 * 1024;
        controller.enqueue(new Uint8Array(64 * 1024).fill(97));
      },
    });
    const streamed = await running.get("/api/plan/attachments?name=spec.md", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: stream,
    });
    expect(streamed.status).toBe(413);
    // Refused near 200 KB, not after reading up to the 6 MB an image may have.
    expect(sent).toBeLessThan(3 * 1024 * 1024);
  });
});
