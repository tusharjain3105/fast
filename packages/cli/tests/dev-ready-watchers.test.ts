// `fast dev` prints "Server active" only once its file watchers are armed: Studio's
// dev child and these tests read that line as "ready", and a file written right
// after it has to be seen.
import { afterAll, describe, expect, it } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI, writeApp } from "./helpers/app-server";

const FILES: Record<string, string> = {
  "routes/index.tsx": `export default function Home() {
  return <p>home</p>;
}
`,
  // Many stylesheets: dev scans them before it watches, which used to widen the window
  // between the ready line and an armed watcher.
  ...Object.fromEntries(
    Array.from({ length: 400 }, (_, i) => [`routes/styles/s${i}.css`, `.s${i} { color: red; }\n`]),
  ),
};

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

interface Started {
  output(): string;
  stop(): Promise<void>;
}

// Writes `edits` the moment the ready line arrives, from the same chunk handler, so
// there is no polling gap for a late watcher to hide in.
async function startDevAndEdit(dir: string, edits: Record<string, string>): Promise<Started> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  let edited = false;
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) {
      out += decoder.decode(chunk);
      if (edited || !/Server active at http:\/\/localhost:\d+/.test(out)) continue;
      edited = true;
      for (const [rel, body] of Object.entries(edits)) writeFileSync(join(dir, rel), body);
    }
  });
  const deadline = Date.now() + 20_000;
  while (!edited && Date.now() < deadline) await Bun.sleep(10);
  return {
    output: () => out,
    stop: async (): Promise<void> => {
      proc.kill();
      await proc.exited;
      await Promise.all(reading);
    },
  };
}

async function waitFor(check: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await Bun.sleep(25);
}

describe("fast dev: the ready line", () => {
  it("a file written right after Server active is seen by both watchers", async () => {
    const dir = writeApp("dev-ready", FILES);
    dirs.push(dir);
    const dev = await startDevAndEdit(dir, {
      // Seen only by the project watcher: a new env.ts is checked, and this one fails.
      "env.ts": `throw new Error("env.ts written after ready");\n`,
      "routes/fresh.tsx": `export default function Fresh() {\n  return <p>fresh</p>;\n}\n`,
    });
    try {
      expect(dev.output()).toContain("Server active");
      await waitFor(
        () => dev.output().includes("written after ready") && dev.output().includes("fresh.tsx"),
        20_000,
      );
      expect(dev.output(), dev.output()).toContain("env.ts written after ready");
      expect(dev.output(), dev.output()).toMatch(/\[hmr\] \w+: fresh\.tsx/);
    } finally {
      await dev.stop();
    }
  }, 60_000);
});
