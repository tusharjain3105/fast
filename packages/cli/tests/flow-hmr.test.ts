import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// A flow file added or edited while fast dev runs: the page that uses it renders (the flow
// store is open for it), an edit takes effect, and its events apply. Before the fix, an app
// that had no flow file when fast dev started never opened the store: the page failed with
// FLOW_PAGE "the flow store is not open" until a restart.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<number>;
}

function write(dir: string, rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

async function serve(dir: string): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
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
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (!found && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (!found) await Bun.sleep(25);
  }
  if (!found) {
    await stop();
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

function loginFlow(label: string): string {
  return `import { flow } from "@fast/core/flow";
export const login = flow("login", {
  from: "page",
  initial: "welcome",
  view: () => ({ label: ${JSON.stringify(label)} }),
  states: {
    welcome: { on: { submit: { handle: ({ to }) => to("done") } } },
    done: { final: true },
  },
});
`;
}

const LOGIN_PAGE = `import { login } from "../flows/login.flow";
export default function Page() {
  const run = login.use();
  return <p id="step">step-{run.state}-{run.view.label}</p>;
}
`;

// A reactive read renders between hydration markers: `step-<!--fast:c0-->done<!--/fast-->`.
function plain(html: string): string {
  return html.replace(/(?:<|\\u003c)!--[\s\S]*?-->/g, "");
}

describe("fast dev: adding and editing a flow file", () => {
  let dir: string;
  let server: Server;

  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-flow-hmr-")));
    mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
    for (const pkg of ["core", "compiler"]) {
      symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
    }
    write(dir, "package.json", JSON.stringify({ name: "flow-hmr", type: "module" }));
    write(
      dir,
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
    );
    write(dir, "fast.config.ts", `export default { validation: "optional" };\n`);
    // No flows/ yet: the app starts without a flow. The page that will use it is there
    // already, so the test does not wait on the route watcher too.
    write(dir, "routes/index.tsx", `export default function Home() { return <p>home</p>; }\n`);
    write(dir, "routes/login.tsx", LOGIN_PAGE);
    server = await serve(dir);
  }, 45_000);

  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function render(): Promise<{ status: number; text: string }> {
    const res = await fetch(`${server.origin}/login`);
    return { status: res.status, text: plain(await res.text()) };
  }

  // `rewrite` writes the file again every 2s while the page lags: fast dev logs "Server
  // active" before its project watcher exists, so under load the first write can land
  // before anything watches for it.
  async function renderUntil(
    text: string,
    rewrite?: () => void,
  ): Promise<{ status: number; text: string }> {
    let page = await render();
    const deadline = Date.now() + 20_000;
    let nextRewrite = Date.now() + 2_000;
    while (!(page.status === 200 && page.text.includes(text)) && Date.now() < deadline) {
      await Bun.sleep(100);
      if (rewrite !== undefined && Date.now() >= nextRewrite) {
        rewrite();
        nextRewrite = Date.now() + 2_000;
      }
      page = await render();
    }
    return page;
  }

  async function submit(eventId: string): Promise<string> {
    const sent = await fetch(`${server.origin}/_fast/flow/login/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId, state: "welcome" }),
    });
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ applied: true, state: "done" });
    const cookie = sent.headers.getSetCookie().find((line) => line.startsWith("fast-flow-login="));
    const page = await fetch(`${server.origin}/login`, {
      headers: { Cookie: (cookie ?? "").split(";")[0] as string },
    });
    return plain(await page.text());
  }

  it("a flow added while fast dev runs: its page renders and its events apply, no restart", async () => {
    const add = (): void => write(dir, "flows/login.flow.tsx", loginFlow("first"));
    add();
    const page = await renderUntil("step-welcome-first", add);
    expect(page.status).toBe(200);
    expect(page.text).toContain("step-welcome-first");
    expect(await submit("ev_hmrevent000000000000001")).toContain("step-done-first");
  }, 45_000);

  it("an edited flow: the page renders the edit, and its events still apply", async () => {
    write(dir, "flows/login.flow.tsx", loginFlow("second"));
    const page = await renderUntil("step-welcome-second");
    expect(page.status).toBe(200);
    expect(page.text).toContain("step-welcome-second");
    expect(await submit("ev_hmrevent000000000000002")).toContain("step-done-second");
  }, 45_000);
});
