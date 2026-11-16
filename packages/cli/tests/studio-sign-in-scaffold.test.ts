// PRD-154 step 4 review: the sign-in a build starts from works in dev and is refused in
// production, as the app's own test (which Studio's checks run) proves.

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { signInFiles } from "../src/studio/sign-in-scaffold";
import { CLI, REPO, writeApp } from "./helpers/app-server";

function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

async function startServer(
  root: string,
  env: Record<string, string | undefined>,
): Promise<{ origin: string; output(): string; stop(): Promise<void> }> {
  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
    cwd: root,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) out += decoder.decode(chunk);
  });
  const deadline = Date.now() + 20_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await Promise.all(reading);
  };
  if (origin === undefined) {
    await stop();
    throw new Error(`fast start did not come up:\n${out}`);
  }
  return { origin, output: () => out, stop };
}

/** The app's zod, as create-fast installs it. */
function linkZod(root: string): void {
  symlinkSync(
    join(REPO, "packages", "core", "node_modules", "zod"),
    join(root, "node_modules", "zod"),
  );
}

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("sign-in scaffold: the dev stand-in", () => {
  it("the app's own test passes: production refuses Cookie: user=admin@x", () => {
    const root = writeApp("studio-sign-in", {});
    dirs.push(root);
    linkZod(root);
    for (const [rel, text] of Object.entries(signInFiles())) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    const run = Bun.spawnSync(["bun", "test"], {
      cwd: root,
      env: { ...cleanEnv(), NODE_ENV: "test" },
    });
    const out = run.stdout.toString() + run.stderr.toString();
    expect(out).toContain("2 pass");
    expect(run.exitCode).toBe(0);
  });

  it("fast start refuses Cookie: user=admin@x on a guarded page and on POST /login", async () => {
    const root = writeApp("studio-sign-in-start", {
      ...signInFiles(),
      "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n",
      "routes/admin/index.tsx": "export default function Admin() { return <h1>admin area</h1>; }\n",
    });
    dirs.push(root);
    linkZod(root);
    rmSync(join(root, "tests"), { recursive: true, force: true });
    // As a deploy builds and runs it. bun test's own NODE_ENV=test would otherwise be inlined
    // into the server bundle.
    const env = { ...cleanEnv(), NODE_ENV: "production" };
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: root, env });
    expect(built.exitCode).toBe(0);
    const server = await startServer(root, env);
    try {
      const forged = await fetch(`${server.origin}/admin`, {
        headers: { cookie: "user=admin@x" },
        redirect: "manual",
      });
      expect(forged.status).toBeGreaterThanOrEqual(500);
      expect(await forged.text()).not.toContain("admin area");
      expect(server.output()).toContain("@fast/session");
      const signIn = await fetch(`${server.origin}/login`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: server.origin },
        body: "email=admin%40x",
        redirect: "manual",
      });
      expect(signIn.headers.get("set-cookie") ?? "").not.toContain("user=admin");
    } finally {
      await server.stop();
    }
  }, 120_000);
});
