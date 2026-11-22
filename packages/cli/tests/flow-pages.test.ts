import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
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

// PRD-150 task 1 (FR1): flow.use() through fast dev and fast start. The run behind the
// visitor cookie renders on first paint and in a navigation partial; static and ISR
// pages go BYPASS; a PPR hole renders per request; fast build leaves a static flow page
// to the server; the browser gets a handle, never the engine; a page without use() pays
// nothing. Task 2 (FR3): the event endpoint, its cookie and its refusals.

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

async function serve(dir: string, command: "dev" | "start"): Promise<Server> {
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
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (!found && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (!found) await Bun.sleep(25);
  }
  if (!found) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

const LOGIN_FLOW = `import { flow } from "@fast/core/flow";
export const HELPER = "server only";
export const login = flow("login", {
  from: "page",
  initial: "identify",
  view: ({ data }) => ({ email: (data.email as string | undefined) ?? null }),
  states: {
    identify: { on: { submit: { handle: ({ input, to }) => to("otp", { email: (input as { email: string }).email }) }, hook: { from: "server", handle: "otp" } } },
    otp: { after: { "10m": "identify" }, on: { back: "identify" } },
  },
});
`;

const ORDER_FLOW = `import { flow } from "@fast/core/flow";
export const order = flow("order", {
  per: ({ orderId }: { orderId: string }) => orderId,
  initial: "checkout",
  access: ({ data }) => data.shared === true,
  states: { checkout: { on: { pay: "paid" } }, paid: { final: true } },
});
`;

const loginPage = (mode: string): string => `import { login } from "../flows/login.flow";
${mode === "ssr" ? "" : `export const renderMode = "${mode}";\n`}export default function Page() {
  const run = login.use();
  return <p id="step">step-{run.state}</p>;
}
`;

const APP: Record<string, string> = {
  "flows/login.flow.ts": LOGIN_FLOW,
  "flows/order.flow.ts": ORDER_FLOW,
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/plain.tsx": `export default function Plain() { return <p>plain</p>; }\n`,
  "routes/login.tsx": loginPage("ssr"),
  "routes/static-login.tsx": loginPage("static"),
  "routes/isr-login.tsx": loginPage("isr"),
  "routes/ppr-login.tsx": `import { Dynamic } from "@fast/core";
import { login } from "../flows/login.flow";
export const renderMode = "ppr";
function Steps() {
  const run = login.use();
  return <p id="step">step-{run.state}</p>;
}
export default function Page() {
  return <main><h1>Sign in</h1><Dynamic fallback={<p>...</p>}><Steps /></Dynamic></main>;
}
`,
  // Keyed runs whose access() reads no session: still never cached.
  "routes/isr-order/[id].tsx": `import { order } from "../../flows/order.flow";
export const renderMode = "isr";
export default function Order({ id }: { id: string }) {
  return <p id="order">order-{order.use({ orderId: id }).state}</p>;
}
`,
  "routes/static-order/[id].tsx": `import { order } from "../../flows/order.flow";
export const renderMode = "static";
export default function Order({ id }: { id: string }) {
  return <p id="order">order-{order.use({ orderId: id }).state}</p>;
}
`,
  // The flow reached through an imported component: not server-nav by itself.
  "components/steps.tsx": `import { login } from "../flows/login.flow";
export function Steps() {
  return <p id="step">step-{login.use().state}</p>;
}
`,
  "routes/indirect.tsx": `import { Steps } from "../components/steps";
export default function Indirect() {
  return <Steps />;
}
`,
  "flows/onboarding.flow.ts": `import { flow } from "@fast/core/flow";
export const onboarding = flow("onboarding", {
  per: "user",
  from: "page",
  initial: "welcome",
  states: { welcome: { on: { next: "profile" } }, profile: {} },
});
`,
  "routes/welcome.tsx": `import { onboarding } from "../flows/onboarding.flow";
export default function Welcome() {
  return <p>welcome-{onboarding.use().state}</p>;
}
`,
  "routes/err403.tsx": `import { error } from "@fast/core/server";
export default function Forbidden(): never {
  throw error(403);
}
`,
  "routes/err500.tsx": `import { error } from "@fast/core/server";
export default function Broken(): never {
  throw error(500, "secret detail of the failure");
}
`,
  "routes/orders/[id].tsx": `import { order } from "../../flows/order.flow";
export default function Order({ id }: { id: string }) {
  return <p id="order">order-{order.use({ orderId: id }).state}</p>;
}
`,
  // Test-only: a run and its cookie, as task 2's event endpoint will create them.
  "routes/api/begin.ts": `import { login } from "../../flows/login.flow";
export async function GET(): Promise<Response> {
  const run = await login.start({}, { key: { visitor: crypto.randomUUID() } });
  await login.send({ id: run.id }, "submit", { email: "ada@example.com" });
  return Response.json({ id: run.id });
}
`,
  "routes/api/order.ts": `import { order } from "../../flows/order.flow";
export async function GET({ query }: { query: Record<string, string> }) {
  const run = await order.start({ shared: query.shared === "1" }, { key: { orderId: query.id } });
  return { id: run.id };
}
`,
};

// Signs in whoever the x-user header names: per: "user" reads Fast.server.user.id. Only
// in the endpoint's app: a middleware-covered route is server-nav, which hides a warning.
const SIGN_IN_MIDDLEWARE = {
  "routes/_middleware.ts": `import type { Middleware } from "@fast/core/server";
const middleware: Middleware = async (ctx, next) => {
  const user = ctx.request.headers.get("x-user");
  if (user) ctx.user = { id: user };
  return next();
};
export default middleware;
`,
};

function writeApp(prefix: string, extra: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write(dir, "package.json", JSON.stringify({ name: "flow-pages", type: "module" }));
  write(
    dir,
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write(dir, "fast.config.ts", `export default { validation: "optional" };\n`);
  for (const [rel, body] of Object.entries({ ...APP, ...extra })) write(dir, rel, body);
  return dir;
}

// A reactive read renders between hydration markers: `step-<!--fast:c0-->otp<!--/fast-->`.
function plain(html: string): string {
  return html.replace(/(?:<|\\u003c)!--[\s\S]*?-->/g, "");
}

function stateOf(html: string): Record<string, unknown> {
  const json = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  return JSON.parse(json?.[1] ?? "{}") as Record<string, unknown>;
}

async function beginRun(server: Server): Promise<string> {
  const res = await fetch(`${server.origin}/api/begin`);
  return ((await res.json()) as { id: string }).id;
}

const cookieFor = (id: string): Record<string, string> => ({ Cookie: `fast-flow-login=${id}` });

describe("fast dev: flow.use() on the server", () => {
  let dir: string;
  let server: Server;

  beforeAll(async () => {
    dir = writeApp("fast-flow-pages-dev-");
    server = await serve(dir, "dev");
  }, 30_000);

  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("no cookie: the first paint is initial, and no cookie is set", async () => {
    const res = await fetch(`${server.origin}/login`);
    const html = await res.text();
    expect(plain(html)).toContain("step-identify");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(stateOf(html)["flow:login"]).toMatchObject({ state: "identify", id: null, rev: 0 });
  });

  it("the visitor cookie: the run's real state, view and timers in the payload", async () => {
    const id = await beginRun(server);
    const html = await (await fetch(`${server.origin}/login`, { headers: cookieFor(id) })).text();
    expect(plain(html)).toContain("step-otp");
    const payload = stateOf(html)["flow:login"] as Record<string, unknown>;
    expect(payload).toMatchObject({
      state: "otp",
      view: { email: "ada@example.com" },
      errors: {},
      // 9a: the cookie is the visitor run's only credential; its id stays out of the page.
      id: null,
      cooldowns: {},
      events: ["back"],
    });
    expect(html).not.toContain(id);
    expect((payload.timers as { to: string }[]).map((timer) => timer.to)).toEqual(["identify"]);
  });

  it("a client navigation's partial carries the same payload, without navigation = server", async () => {
    const id = await beginRun(server);
    const res = await fetch(`${server.origin}/__fast/nav/login`, { headers: cookieFor(id) });
    expect(res.status).toBe(200);
    const partial = (await res.json()) as { html: string; state: Record<string, unknown> };
    expect(plain(partial.html)).toContain("step-otp");
    expect(partial.state["flow:login"]).toMatchObject({ state: "otp", id: null });
  });

  it("a keyed run: access() allows it, refuses with 404, and a missing key is 404", async () => {
    await fetch(`${server.origin}/api/order?id=shared1&shared=1`);
    await fetch(`${server.origin}/api/order?id=private1`);
    const shared = await fetch(`${server.origin}/orders/shared1`);
    expect(shared.status).toBe(200);
    expect(plain(await shared.text())).toContain("order-checkout");
    expect((await fetch(`${server.origin}/orders/private1`)).status).toBe(404);
    expect((await fetch(`${server.origin}/orders/nope`)).status).toBe(404);
  });

  for (const mode of ["static", "isr"]) {
    it(`a ${mode} page with a keyed run whose access() reads no session: BYPASS`, async () => {
      await fetch(`${server.origin}/api/order?id=k-${mode}&shared=1`);
      for (let i = 0; i < 2; i++) {
        const res = await fetch(`${server.origin}/${mode}-order/k-${mode}`);
        expect(res.headers.get("x-fast-cache")).toBe("BYPASS");
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(plain(await res.text())).toContain("order-checkout");
      }
    });

    it(`a ${mode} page: rendered per request (BYPASS) with the dev warning`, async () => {
      const id = await beginRun(server);
      const res = await fetch(`${server.origin}/${mode}-login`, { headers: cookieFor(id) });
      expect(res.headers.get("x-fast-cache")).toBe("BYPASS");
      expect(plain(await res.text())).toContain("step-otp");
      const other = await fetch(`${server.origin}/${mode}-login`);
      expect(other.headers.get("x-fast-cache")).toBe("BYPASS");
      expect(plain(await other.text())).toContain("step-identify");
      expect(server.output()).toContain(
        `has renderMode "${mode}" and read cookie "fast-flow-login"`,
      );
    });
  }

  it("a ppr page with the flow in <Dynamic>: the shell is cached, the hole is per visitor", async () => {
    const first = await fetch(`${server.origin}/ppr-login`);
    expect(first.headers.get("x-fast-cache")).toBe("MISS");
    expect(plain(await first.text())).toContain("step-identify");
    const id = await beginRun(server);
    const second = await fetch(`${server.origin}/ppr-login`, { headers: cookieFor(id) });
    expect(second.headers.get("x-fast-cache")).toBe("HIT");
    const html = await second.text();
    expect(plain(html)).toContain("step-otp");
    const holeState =
      /<script type="application\/json" id="fast-flow-state"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    expect(JSON.parse(holeState?.[1] ?? "{}")["flow:login"]).toMatchObject({
      state: "otp",
      id: null,
    });
    expect(html).not.toContain(id);
  });

  it("the browser gets a handle for each flow export, never the engine", async () => {
    const res = await fetch(`${server.origin}/flows/login.flow.ts`);
    expect(res.status).toBe(200);
    const code = await res.text();
    expect(code).toContain('flowClient("login")');
    expect(code).toContain("flowServerOnly");
    expect(code).not.toContain('@fast/core/flow"');
    expect(code).not.toContain("states");
  });

  it("a flow reached through a component on a client-nav route: a dev warning names the fix", async () => {
    const res = await fetch(`${server.origin}/indirect`);
    expect(plain(await res.text())).toContain("step-identify");
    expect(server.output()).toContain(
      '[flows] routes/indirect.tsx renders flow "login" through a layout or an imported component',
    );
    expect(server.output()).toContain(
      'Add export const navigation = "server" to routes/indirect.tsx',
    );
    // A page that imports the flow itself is server-nav, so it gets no warning.
    await fetch(`${server.origin}/login`);
    expect(server.output()).not.toContain("[flows] routes/login.tsx");
  });

  it("10a: per user with nobody signed in renders initial; the first event answers 401", async () => {
    const res = await fetch(`${server.origin}/welcome`);
    expect(res.status).toBe(200);
    expect(plain(await res.text())).toContain("welcome-welcome");
    const event = await fetch(`${server.origin}/_fast/flow/onboarding/next`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: "ev_signedout000000000001", state: "welcome" }),
    });
    expect(event.status).toBe(401);
    expect(event.headers.get("content-type")).toContain("application/problem+json");
  });

  it("a page without use() pays nothing: no cookie, no flow state", async () => {
    const res = await fetch(`${server.origin}/plain`);
    const html = await res.text();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(Object.keys(stateOf(html)).filter((key) => key.startsWith("flow:"))).toEqual([]);
  });
});

describe("fast dev: the event endpoint", () => {
  let dir: string;
  let server: Server;

  beforeAll(async () => {
    dir = writeApp("fast-flow-events-dev-", SIGN_IN_MIDDLEWARE);
    server = await serve(dir, "dev");
  }, 30_000);

  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const postEvent = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.origin}/_fast/flow/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  it("the first event sets the HttpOnly visitor cookie; the page then renders the new step", async () => {
    const res = await postEvent("login/submit", {
      eventId: "ev_firstevent00000000001",
      state: "identify",
      input: { email: "ada@example.com" },
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({
      applied: true,
      state: "otp",
      id: null,
      events: ["back"],
    });
    const cookie = res.headers.getSetCookie().find((line) => line.startsWith("fast-flow-login="));
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    const runId = /^fast-flow-login=([^;]+)/.exec(cookie ?? "")?.[1] as string;
    // 9a: the run id is in the cookie and nowhere in the answer or the page.
    expect(text).not.toContain(runId);
    const page = await fetch(`${server.origin}/login`, { headers: cookieFor(runId) });
    const html = await page.text();
    expect(plain(html)).toContain("step-otp");
    expect(html).not.toContain(runId);

    const again = await postEvent(
      "login/back",
      { eventId: "ev_secondevent0000000001", state: "otp" },
      cookieFor(runId),
    );
    expect(await again.json()).toMatchObject({ applied: true, state: "identify" });
    expect(again.headers.getSetCookie()).toEqual([]);
  });

  it("refusals: a form body without the CSRF token, a server-only event, a stale tab", async () => {
    const form = await fetch(`${server.origin}/_fast/flow/login/submit`, {
      method: "POST",
      body: new URLSearchParams({ email: "ada@example.com" }),
    });
    expect(form.status).toBe(403);
    expect(await form.text()).toContain("CSRF");
    const hook = await postEvent("login/hook", { eventId: "ev_serveronly00000000001" });
    expect(hook.status).toBe(404);
    const id = await beginRun(server);
    const stale = await postEvent(
      "login/submit",
      { eventId: "ev_staletab0000000000001", state: "identify", input: { email: "x@example.com" } },
      cookieFor(id),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ state: "otp", view: { email: "ada@example.com" } });
  });

  it("a body over security.bodyLimit is a 413 before the endpoint reads it", async () => {
    const res = await postEvent("login/submit", {
      eventId: "ev_toolargebody0000000001",
      input: { email: "x".repeat(1_100_000) },
    });
    expect(res.status).toBe(413);
  });

  it("per user: the root middleware's user keys the run, and its id may be sent", async () => {
    const res = await postEvent(
      "onboarding/next",
      { eventId: "ev_usernext0000000000001", state: "welcome" },
      { "x-user": "u7" },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { state: string; id: string };
    expect(body.state).toBe("profile");
    expect(body.id).toMatch(/^run_/);
    const page = await fetch(`${server.origin}/welcome`, { headers: { "x-user": "u7" } });
    expect(plain(await page.text())).toContain("welcome-profile");
  });
});

const ASK_FLOW = `import { flow } from "@fast/core/flow";
export const ask = flow("ask", {
  from: "page",
  initial: "name",
  view: ({ data }) => ({ name: (data.name as string | undefined) ?? "" }),
  states: {
    name: {
      on: {
        submit: {
          handle: ({ input, to, fail }) => {
            const name = String((input as { name?: unknown }).name ?? "").trim();
            return name ? to("done", { name }) : fail({ name: "Enter a name" });
          },
        },
      },
    },
    done: { on: { back: "name" } },
  },
});
`;

const ASK_PAGE = `import { ask } from "../flows/ask.flow";
export default function Ask() {
  const run = ask.use();
  return (
    <main>
      <p id="step">step-{run.state}</p>
      <p id="err">err-{run.errors.name ?? ""}</p>
      <p id="notice">notice-{run.notice ?? ""}</p>
      <form action={run.event("submit")}><input name="name" /><button>Go</button></form>
      <form action={run.event("back")}><button>Back</button></form>
    </main>
  );
}
`;

// What a browser keeps: each Set-Cookie applied in turn, Max-Age=0 removing it.
function applyCookies(jar: Map<string, string>, response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at).trim();
    if (/Max-Age=0\b/.test(line)) jar.delete(name);
    else jar.set(name, pair.slice(at + 1));
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function hiddenFields(html: string, formIndex: number): Record<string, string> {
  const form = html.split("<form").slice(1)[formIndex] ?? "";
  const fields: Record<string, string> = {};
  for (const match of form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
    fields[match[1] as string] = (match[2] as string).replaceAll("&amp;", "&");
  }
  return fields;
}

describe("fast dev: forms without JavaScript (task 3)", () => {
  let dir: string;
  let server: Server;

  beforeAll(async () => {
    dir = writeApp("fast-flow-forms-dev-", {
      "flows/ask.flow.ts": ASK_FLOW,
      "routes/ask.tsx": ASK_PAGE,
    });
    server = await serve(dir, "dev");
  }, 30_000);

  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  async function page(jar: Map<string, string>): Promise<string> {
    const res = await fetch(`${server.origin}/ask?from=test`, {
      headers: { Cookie: cookieHeader(jar) },
    });
    applyCookies(jar, res);
    return res.text();
  }

  async function submit(
    jar: Map<string, string>,
    event: string,
    fields: Record<string, string>,
  ): Promise<Response> {
    const res = await fetch(`${server.origin}/_fast/flow/ask/${event}`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: cookieHeader(jar), "Sec-Fetch-Dest": "document", Accept: "text/html" },
      body: new URLSearchParams(fields),
    });
    applyCookies(jar, res);
    return res;
  }

  it("walks the steps by plain forms: errors after the redirect once, the new step, a resubmit applied once", async () => {
    const jar = new Map<string, string>();
    const first = await page(jar);
    expect(first).toContain('method="post"');
    const blank = hiddenFields(first, 0);
    expect(blank._event).toMatch(/^ev_/);
    expect(blank._state).toBe("name");
    expect(blank._return).toBe("/ask?from=test");
    expect(blank._csrf).toBe(jar.get("fast-csrf") as string);

    // The first event fails validation: the run is created, the error comes back once.
    const wrong = await submit(jar, "submit", { ...blank, name: " " });
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get("location")).toBe("/ask?from=test");
    expect(jar.has("fast-flow-ask")).toBe(true);
    expect(jar.has("fast-flow-msg-ask")).toBe(true);
    const withError = await page(jar);
    expect(plain(withError)).toContain("err-Enter a name");
    expect(jar.has("fast-flow-msg-ask")).toBe(false);
    const reloaded = await page(jar);
    expect(plain(reloaded)).toContain("err-</p>");

    const named = hiddenFields(reloaded, 0);
    const done = await submit(jar, "submit", { ...named, name: "Ada" });
    expect(done.status).toBe(303);
    expect(plain(await page(jar))).toContain("step-done");

    const back = await submit(jar, "back", hiddenFields(await page(jar), 1));
    expect(back.status).toBe(303);
    expect(plain(await page(jar))).toContain("step-name");
    // The old form sent again (refresh, back button): the same event id, not applied twice.
    const again = await submit(jar, "submit", { ...named, name: "Ada" });
    expect(again.status).toBe(303);
    expect(plain(await page(jar))).toContain("step-name");
  });

  it("a stale form shows the notice; no CSRF token is a 303 too, never a JSON page", async () => {
    const jar = new Map<string, string>();
    // Two tabs on the first step: the second one's form is stale once the first moved on.
    const firstTab = await page(jar);
    const secondTab = await page(jar);
    await submit(jar, "submit", { ...hiddenFields(firstTab, 0), name: "Grace" });
    const stale = await submit(jar, "submit", { ...hiddenFields(secondTab, 0), name: "Again" });
    expect(stale.status).toBe(303);
    expect(plain(await page(jar))).toContain("notice-This step was already completed");

    const forged = await submit(new Map(), "submit", { name: "x", _return: "//evil.example" });
    expect(forged.status).toBe(303);
    expect(forged.headers.get("location")).toBe("/");
  });
});

describe("fast dev: an app with no flows has no event endpoint", () => {
  let dir: string;
  let server: Server;

  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-flow-none-")));
    mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
    for (const pkg of ["core", "compiler"]) {
      symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
    }
    write(dir, "package.json", JSON.stringify({ name: "no-flows", type: "module" }));
    write(dir, "routes/index.tsx", `export default function Home() { return <p>home</p>; }\n`);
    server = await serve(dir, "dev");
  }, 30_000);

  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the path is an ordinary unknown route: 404, no cookie", async () => {
    const res = await fetch(`${server.origin}/_fast/flow/login/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: "ev_noflowsapp00000000001" }),
    });
    expect(res.status).toBe(404);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(res.headers.get("content-type") ?? "").not.toContain("problem+json");
  });
});

describe("fast build and fast start: a static page that uses a flow", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("fast-flow-pages-build-");
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("is not pre-rendered: fast start renders it per request", async () => {
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    const log = built.stdout.toString() + built.stderr.toString();
    expect(built.exitCode).toBe(0);
    expect(log).toContain("Not pre-rendered: /static-login");
    expect(log).toContain('flow "login"');
    // The client bundle carries handles, never the engine or a flow's handlers.
    const client = join(dir, ".fast", "dist", "client");
    const bundled = [...new Bun.Glob("**/*.js").scanSync(client)]
      .map((file) => readFileSync(join(client, file), "utf8"))
      .join("\n");
    expect(bundled).toContain("fast-flow-state");
    expect(bundled).not.toContain("fast_flow_runs");
    // Engine and store code: an engine message and the store's table and error names.
    for (const marker of ["are kept for the engine", "fast_flow_effects", "FLOW_HANDLER"]) {
      expect(bundled).not.toContain(marker);
    }
    expect(bundled).not.toContain("ada@example.com");

    const server = await serve(dir, "start");
    try {
      const id = await beginRun(server);
      // The server inherits bun test's NODE_ENV=test, so over http the plain name.
      const res = await fetch(`${server.origin}/static-login`, { headers: cookieFor(id) });
      expect(res.headers.get("x-fast-cache")).toBe("BYPASS");
      expect(plain(await res.text())).toContain("step-otp");
      const fresh = await fetch(`${server.origin}/login`);
      expect(plain(await fresh.text())).toContain("step-identify");

      // hideErrors is on under fast start: a 4xx from a render answers with its status,
      // a 5xx keeps the generic page and logs its request id.
      const forbidden = await fetch(`${server.origin}/err403`);
      expect(forbidden.status).toBe(403);
      expect(await forbidden.text()).toContain("403 Forbidden");
      const broken = await fetch(`${server.origin}/err500`);
      expect(broken.status).toBe(500);
      const body = await broken.text();
      expect(body).not.toContain("secret detail");
      const requestId = /Request id: <code>([^<]+)<\/code>/.exec(body)?.[1];
      expect(requestId).toBeDefined();
      expect(server.output()).toContain(requestId as string);
      expect(server.output()).not.toContain("403 Forbidden");
    } finally {
      await server.stop();
    }
  }, 90_000);
});

// ---------------------------------------------------------------------------
// Task 4: email links, the app's link page, and step URLs through dev and start
// ---------------------------------------------------------------------------

const TASK4: Record<string, string> = {
  "fast.config.ts": `export default { validation: "optional", server: { origin: "https://mail.example.test" } };\n`,
  "flows/magic.flow.ts": `import { flow } from "@fast/core/flow";
const box = globalThis as { __magicLink?: string };
export const magic = flow("magic", {
  initial: "wait",
  view: ({ data }) => ({ identifier: (data.email as string | undefined) ?? null }),
  states: {
    wait: {
      title: "Check your email",
      enter: ({ link }) => { box.__magicLink = link("go", { otherDevice: "approve" }); },
      on: { go: { handle: ({ to }) => to("done") } },
    },
    done: { final: true },
  },
});
export function lastMagicLink(): string | undefined { return box.__magicLink; }
`,
  "routes/api/magic.ts": `import { magic, lastMagicLink } from "../../flows/magic.flow";
export async function GET() {
  await magic.start({ email: "ada@example.com" }, { key: { visitor: crypto.randomUUID() } });
  return { link: lastMagicLink() };
}
`,
  "routes/_flow-link.tsx": `export default function LinkPage(props: { kind: string; title: string; device: string | null; identifier: string | null }) {
  return <main id="app-link"><h1>{props.title}</h1><p>kind-{props.kind}</p><p>for-{props.identifier}</p></main>;
}
`,
  "flows/stepper.flow.ts": `import { flow } from "@fast/core/flow";
export const stepper = flow("stepper", {
  from: "page",
  urls: true,
  initial: "first",
  states: { first: { title: "First step", on: { next: "second" } }, second: {} },
});
`,
  "routes/stepper.tsx": `import { stepper } from "../flows/stepper.flow";
const seen = globalThis as { __renders?: number };
export default function Stepper() {
  seen.__renders = (seen.__renders ?? 0) + 1;
  return <p id="step">step-{stepper.use().state}</p>;
}
`,
  // A flow page without urls: its paths below are the plain 404, with no render.
  "routes/counted.tsx": `import { login } from "../flows/login.flow";
const seen = globalThis as { __renders?: number };
export default function Counted() {
  seen.__renders = (seen.__renders ?? 0) + 1;
  return <p id="step">step-{login.use().state}</p>;
}
`,
  "routes/api/renders.ts": `export function GET() {
  return { renders: (globalThis as { __renders?: number }).__renders ?? 0 };
}
`,
};

for (const mode of ["dev", "start"] as const) {
  describe(`fast ${mode}: email links and step URLs (task 4)`, () => {
    let dir: string;
    let server: Server;

    beforeAll(async () => {
      dir = writeApp(`fast-flow-links-${mode}-`, TASK4);
      if (mode === "start") {
        const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
        if (built.exitCode !== 0) {
          throw new Error(built.stdout.toString() + built.stderr.toString());
        }
      }
      server = await serve(dir, mode);
    }, 90_000);

    afterAll(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    it("link() builds on server.origin; the app's _flow-link page renders the props", async () => {
      const made = await fetch(`${server.origin}/api/magic`);
      const { link } = (await made.json()) as { link: string };
      expect(link).toMatch(/^https:\/\/mail\.example\.test\/_fast\/link\/[0-9A-Za-z]{32}$/);
      const res = await fetch(`${server.origin}${new URL(link).pathname}`, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Firefox/130.0" },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      const html = plain(await res.text());
      expect(html).toContain('id="app-link"');
      expect(html).toContain("kind-approve");
      expect(html).toContain("for-ada@example.com");
    });

    it("urls: the bare page redirects to the step; the step path renders with its title", async () => {
      const bare = await fetch(`${server.origin}/stepper`, { redirect: "manual" });
      expect(bare.status).toBe(302);
      expect(bare.headers.get("location")).toBe("/stepper/first");
      const step = await fetch(`${server.origin}/stepper/first`);
      expect(step.status).toBe(200);
      const html = await step.text();
      expect(plain(html)).toContain("step-first");
      expect(html).toContain("<title>First step</title>");
      const other = await fetch(`${server.origin}/stepper/second`, { redirect: "manual" });
      expect(other.headers.get("location")).toBe("/stepper/first");
      // A flow page without urls takes no step paths.
      expect((await fetch(`${server.origin}/login/otp`)).status).toBe(404);
    });

    it("a path under a flow page that is not a urls step: the plain 404, nothing rendered", async () => {
      const renders = async (): Promise<number> =>
        ((await (await fetch(`${server.origin}/api/renders`)).json()) as { renders: number })
          .renders;
      expect((await fetch(`${server.origin}/counted`)).status).toBe(200);
      const before = await renders();
      for (const path of ["/counted/identify", "/counted/x", "/stepper/junk"]) {
        const res = await fetch(`${server.origin}${path}`, { redirect: "manual" });
        expect(res.status).toBe(404);
      }
      expect(await renders()).toBe(before);
    });
  });
}

describe("a route at a urls flow's step path (task 4 review)", () => {
  it("fails fast build, naming both files", () => {
    const dir = writeApp("fast-flow-collide-", {
      ...TASK4,
      // PRD-161: a page beside a folder of routes has no key, so this one reaches the step by path.
      "routes/second.tsx": `export const path = "/stepper/second";\nexport default function Second() { return <p>second</p>; }\n`,
    });
    try {
      const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
      const log = built.stdout.toString() + built.stderr.toString();
      expect(built.exitCode).not.toBe(0);
      expect(log).toContain("/stepper/second");
      expect(log).toContain('the step "second"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  it("fast dev warns once", async () => {
    const dir = writeApp("fast-flow-collide-dev-", {
      ...TASK4,
      // PRD-161: a page beside a folder of routes has no key, so this one reaches the step by path.
      "routes/second.tsx": `export const path = "/stepper/second";\nexport default function Second() { return <p>second</p>; }\n`,
    });
    const server = await serve(dir, "dev");
    try {
      expect(server.output()).toContain('the step "second"');
    } finally {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("fast dev: editing a urls flow refreshes its pages' step paths (task 4 re-review)", () => {
  it("a state added to the flow file is a step path without a restart", async () => {
    const dir = writeApp("fast-flow-steps-reload-", TASK4);
    const server = await serve(dir, "dev");
    try {
      expect((await fetch(`${server.origin}/stepper/third`)).status).toBe(404);
      write(
        dir,
        "flows/stepper.flow.ts",
        TASK4["flows/stepper.flow.ts"].replace("second: {}", "second: {}, third: {}"),
      );
      let status = 404;
      // Up to 30 s: under a parallel suite the file watcher and the rebuild can lag well past 6 s.
      const deadline = Date.now() + 30_000;
      while (status === 404 && Date.now() < deadline) {
        await Bun.sleep(100);
        status = (await fetch(`${server.origin}/stepper/third`, { redirect: "manual" })).status;
      }
      // The run is on its first step: the new step's path is a page that redirects there.
      expect(status).toBe(302);
    } finally {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
