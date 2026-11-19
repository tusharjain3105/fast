// PRD-154 step 4 review: the sign-in a build starts from works in dev and is refused in
// production, as the app's own test (which Studio's checks run) proves.

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { DEV_SIGN_IN_ENV } from "../src/studio/dev-users";
import { signInFiles } from "../src/studio/sign-in-scaffold";
import { CLI, REPO, writeApp } from "./helpers/app-server";

function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
}

async function startServer(
  root: string,
  env: Record<string, string | undefined>,
  command: "start" | "dev" = "start",
): Promise<{ origin: string; output(): string; stop(): Promise<void> }> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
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
    throw new Error(`fast ${command} did not come up:\n${out}`);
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
    expect(out).toContain("3 pass");
    expect(run.exitCode).toBe(0);
  });

  // Built however it was built, a server Studio did not start refuses: NODE_ENV at build time
  // decides nothing, and a marker set while building is not baked into the bundle.
  const builds: [string, Record<string, string>][] = [
    ["NODE_ENV=production", { NODE_ENV: "production" }],
    ["NODE_ENV=development", { NODE_ENV: "development" }],
    [
      "NODE_ENV=test and Studio's marker set while building",
      { NODE_ENV: "test", [DEV_SIGN_IN_ENV]: "1" },
    ],
  ];
  for (const [label, buildEnv] of builds) {
    it(`fast start of an app built with ${label} refuses Cookie: user=admin@x`, async () => {
      const root = writeApp("studio-sign-in-start", {
        ...signInFiles(),
        "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n",
        "routes/admin/index.tsx":
          "export default function Admin() { return <h1>admin area</h1>; }\n",
      });
      dirs.push(root);
      linkZod(root);
      rmSync(join(root, "tests"), { recursive: true, force: true });
      const env = cleanEnv();
      delete env[DEV_SIGN_IN_ENV];
      const built = Bun.spawnSync(["bun", CLI, "build"], {
        cwd: root,
        env: { ...env, ...buildEnv },
      });
      expect(built.exitCode).toBe(0);
      const server = await startServer(root, { ...env, NODE_ENV: buildEnv.NODE_ENV });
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
  }

  it("fast dev started with Studio's marker signs in; without it, it refuses", async () => {
    const root = writeApp("studio-sign-in-dev", {
      ...signInFiles(),
      "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n",
      "routes/admin/index.tsx": "export default function Admin() { return <h1>admin area</h1>; }\n",
    });
    dirs.push(root);
    linkZod(root);
    const env = cleanEnv();
    delete env[DEV_SIGN_IN_ENV];
    for (const marker of [true, false]) {
      const server = await startServer(
        root,
        { ...env, NODE_ENV: "development", ...(marker ? { [DEV_SIGN_IN_ENV]: "1" } : {}) },
        "dev",
      );
      try {
        const res = await fetch(`${server.origin}/admin`, {
          headers: { cookie: "user=admin@x" },
          redirect: "manual",
        });
        const admitted = res.status === 200 && (await res.text()).includes("admin area");
        expect({ marker, admitted }).toEqual({ marker, admitted: marker });
      } finally {
        await server.stop();
      }
    }
  }, 120_000);
});
