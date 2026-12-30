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

import { withoutDevTags } from "./helpers/dev-tags";

// PRD-49: a <Form of> posted with JavaScript off, on the real request path of fast dev and
// fast start. CSRF and the body limit first, the action id before any app code, then
// validation, the action once, and a 303; every render mode answers a post fresh.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const CORE_MODULES = join(REPO, "packages", "core", "node_modules");

const FIELDS = `
  fields: {
    handle: { value: "", validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null) },
    email: { value: "", validate: (v: string) => (v.includes("@") ? null : "That is not an email address.") },
    age: { value: 0 },
    agree: { value: false },
    address: { city: { value: "" } },
  },`;

const MARKUP = (name: string): string => `
  <Form of={${name}} class="signup">
    <input bind:value={${name}.handle} />
    <Show when={${name}.handle.error !== null}><p class="error" data-for="handle">{${name}.handle.error}</p></Show>
    <input bind:value={${name}.email} />
    <Show when={${name}.email.error !== null}><p class="error" data-for="email">{${name}.email.error}</p></Show>
    <input type="number" bind:value={${name}.age} />
    <input type="checkbox" bind:checked={${name}.agree} />
    <input bind:value={${name}.address.city} />
    <Show when={${name}.submitError !== null}><p class="submit-error">{String((${name}.submitError as Error).message)}</p></Show>
    <button>Create</button>
  </Form>`;

function page(mode: string, redirect: string | null): string {
  return (
    `import { Form, form, Show } from "@fast/core";\n` +
    `import { createAccount } from "../server/signup.server";\n` +
    `export const renderMode = ${JSON.stringify(mode)};\n` +
    `const signup = form({${FIELDS}\n  action: createAccount,\n` +
    (redirect === null ? "" : `  redirect: ${JSON.stringify(redirect)},\n`) +
    `});\n` +
    `export default function Page() {\n  return (<main><h1>${mode}</h1>${MARKUP("signup")}</main>);\n}\n`
  );
}

const APP: Record<string, string> = {
  "server/signup.server.ts":
    `import { appendFileSync } from "node:fs";\n` +
    `function record(line: string) { appendFileSync(process.env.ACTION_LOG!, line + "\\n"); }\n` +
    `import { error, rpc } from "@fast/core/server";\nimport { z } from "zod";\n` +
    `const Values = z.object({ handle: z.string(), email: z.string(), age: z.number().nullable(), agree: z.boolean(), address: z.object({ city: z.string() }) });\n` +
    `export const createAccount = rpc(z.tuple([Values]), async (values) => {\n` +
    `  record("ACTION RAN " + JSON.stringify(values));\n` +
    `  if (values.handle === "taken") throw error(409, "That handle is taken.");\n` +
    `  if (values.handle === "crash") throw new Error("database is down at db.internal:5432");\n` +
    `});\n` +
    `export const other = rpc(async () => { record("OTHER RAN"); });\n`,
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/welcome.tsx": `export default function Welcome() { return <p>welcome</p>; }\n`,
  "routes/signup.tsx": page("ssr", "/welcome"),
  "routes/same.tsx": page("ssr", null),
  "routes/static.tsx": page("static", "/welcome"),
  "routes/isr.tsx": page("isr", "/welcome"),
  "routes/ppr.tsx": page("ppr", "/welcome"),
  // A form made inside the component: found by rendering the page.
  "routes/inner.tsx":
    `import { Form, form, Show } from "@fast/core";\n` +
    `import { createAccount } from "../server/signup.server";\n` +
    `export default function Page() {\n  const inner = form({${FIELDS}\n  action: createAccount, redirect: "/welcome" });\n` +
    `  return (<main>${MARKUP("inner")}</main>);\n}\n`,
  // A loader that reads the posted body: each render of the post can still read it.
  "routes/reads.tsx":
    `import { Form, form, Show } from "@fast/core";\n` +
    `import { createAccount } from "../server/signup.server";\n` +
    `export async function loader({ request }) {\n` +
    `  const seen = request.method === "POST" ? String((await request.formData()).get("handle")) : "none";\n` +
    `  return { seen };\n}\n` +
    `const reads = form({${FIELDS}\n  action: createAccount, redirect: "/welcome" });\n` +
    `export default function Page({ data }) {\n  return (<main><p class="seen">loader saw {data.seen}</p>${MARKUP("reads")}</main>);\n}\n`,
  "fast.config.ts": `export default { security: { bodyLimit: 4096 } };\n`,
};

let root = "";
let dir = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-form-posts-")));
  dir = join(root, "app");
  const write = (rel: string, body: string): void => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  symlinkSync(realpathSync(join(CORE_MODULES, "zod")), join(dir, "node_modules", "zod"));
  write("package.json", JSON.stringify({ name: "form-posts", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(APP)) write(rel, body);
  // validation is left at "required": the action's schema is what lets the build pass.
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stdout}\n${built.stderr}`);
  }
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(command: "start" | "dev"): Promise<Server> {
  // As a deploy runs it: bun test's NODE_ENV=test would keep fast start out of production.
  // The response can arrive before a subprocess log line. Record each action before it
  // returns so a later request never inherits the previous request's output.
  const actions = join(root, command + "-actions.log");
  writeFileSync(actions, "");
  const env: NodeJS.ProcessEnv = { ...process.env, ACTION_LOG: actions };
  delete env.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) out += decoder.decode(chunk);
  };
  const reading = Promise.all([read(proc.stdout), read(proc.stderr)]);
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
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
  return { origin: found, output: () => readFileSync(actions, "utf8"), stop };
}

interface Page {
  status: number;
  headers: Headers;
  html: string;
  /** The cookie to send back, as `name=value`. */
  cookie: string;
  token: string;
  actionId: string;
}

async function open(origin: string, path: string, cookie = ""): Promise<Page> {
  const res = await fetch(origin + path, { headers: cookie === "" ? {} : { cookie } });
  const html = withoutDevTags(await res.text());
  const pair = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return {
    status: res.status,
    headers: res.headers,
    html,
    cookie: pair === "" ? cookie : pair,
    token: /name="_csrf" value="([^"]*)"/.exec(html)?.[1] ?? "",
    actionId: /name="_fast_action" value="([^"]*)"/.exec(html)?.[1] ?? "",
  };
}

function post(
  origin: string,
  path: string,
  fields: Record<string, string>,
  cookie: string,
): Promise<Response> {
  return fetch(origin + path, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body: new URLSearchParams(fields).toString(),
  });
}

function ranCount(server: Server): number {
  return server.output().split("ACTION RAN").length - 1;
}

const VALID = {
  handle: "ada",
  email: "ada@fast.dev",
  age: "36",
  agree: "on",
  "address.city": "Paris",
};

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command}: <Form> posted without JavaScript`, () => {
    let server: Server;
    let signup: Page;
    beforeAll(async () => {
      server = await serve(command);
      signup = await open(server.origin, "/signup");
    });
    afterAll(async () => {
      await server.stop();
    });

    it("renders a real form: method, action, action id, token and field names", () => {
      expect(signup.status).toBe(200);
      expect(signup.html).toMatch(/<form method="post" action="\/signup" class="signup"/);
      expect(signup.actionId).toMatch(/^[0-9a-f]{32}$/);
      expect(signup.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      for (const name of ["handle", "email", "age", "agree", "address.city"]) {
        expect(signup.html).toContain(`name="${name}"`);
      }
      // A page carrying a token is the visitor's own: never shared, never compressed.
      expect(signup.headers.get("cache-control")).toBe("private, no-store");
    });

    it("a valid post calls the action once with typed values and answers 303", async () => {
      const before = ranCount(server);
      const res = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: signup.token, ...VALID },
        signup.cookie,
      );
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/welcome");
      expect(ranCount(server)).toBe(before + 1);
      expect(server.output()).toContain(
        'ACTION RAN {"handle":"ada","email":"ada@fast.dev","age":36,"agree":true,"address":{"city":"Paris"}}',
      );
    });

    it("without a redirect the 303 goes back to the same page", async () => {
      const before = ranCount(server);
      const same = await open(server.origin, "/same?ref=x", signup.cookie);
      const res = await post(
        server.origin,
        "/same?ref=x",
        { _fast_action: same.actionId, _csrf: signup.token, ...VALID },
        signup.cookie,
      );
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/same?ref=x");
      expect(ranCount(server)).toBe(before + 1);
    });

    it("an invalid post is a 422 re-render with the values kept and the errors in place", async () => {
      const before = ranCount(server);
      const res = await post(
        server.origin,
        "/signup",
        {
          _fast_action: signup.actionId,
          _csrf: signup.token,
          handle: "ad",
          email: "nope",
          age: "",
          "address.city": "Lyon",
        },
        signup.cookie,
      );
      expect(res.status).toBe(422);
      expect(res.headers.get("cache-control")).toContain("no-store");
      const html = withoutDevTags(await res.text());
      expect(html).toMatch(/<input value="ad" name="handle"/);
      expect(html).toMatch(/<input value="nope" name="email"/);
      expect(html).toMatch(/<input value="Lyon" name="address.city"/);
      expect(html).toMatch(/data-for="handle"[^>]*>(<!--[^>]*-->)?At least 3 characters\./);
      expect(html).toMatch(/data-for="email"[^>]*>(<!--[^>]*-->)?That is not an email address\./);
      expect(ranCount(server)).toBe(before);
    });

    it("an Error the action throws is a 400 re-render with submitError", async () => {
      const res = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: signup.token, ...VALID, handle: "taken" },
        signup.cookie,
      );
      expect(res.status).toBe(400);
      const html = withoutDevTags(await res.text());
      expect(html).toMatch(/class="submit-error"[^>]*>(<!--[^>]*-->)?That handle is taken\./);
      expect(html).toMatch(/<input value="taken" name="handle"/);
    });

    it("an unexpected throw shows its message in dev and a generic one in production", async () => {
      const res = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: signup.token, ...VALID, handle: "crash" },
        signup.cookie,
      );
      expect(res.status).toBe(400);
      const html = withoutDevTags(await res.text());
      if (command === "dev") expect(html).toContain("database is down");
      else {
        expect(html).not.toContain("db.internal");
        expect(html).toContain("Internal Server Error");
      }
    });

    it("a missing or wrong CSRF token is a 403 and nothing runs", async () => {
      const before = ranCount(server);
      const missing = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, ...VALID },
        signup.cookie,
      );
      expect(missing.status).toBe(403);
      const wrong = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: "x".repeat(43), ...VALID },
        signup.cookie,
      );
      expect(wrong.status).toBe(403);
      const noCookie = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: signup.token, ...VALID },
        "",
      );
      expect(noCookie.status).toBe(403);
      expect(ranCount(server)).toBe(before);
    });

    it("an unknown action id, or a function no form on the page uses, is refused", async () => {
      const before = ranCount(server);
      const unknown = await post(
        server.origin,
        "/signup",
        { _fast_action: "0".repeat(32), _csrf: signup.token, ...VALID },
        signup.cookie,
      );
      expect(unknown.status).toBe(400);
      const otherId = await fetch(`${server.origin}/__fast/rpc`, { method: "GET" });
      expect(otherId.status).toBe(405);
      expect(ranCount(server)).toBe(before);
      expect(server.output()).not.toContain("OTHER RAN");
    });

    it("a body over the limit is a 413 before anything runs", async () => {
      const before = ranCount(server);
      const res = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: signup.token, ...VALID, handle: "a".repeat(8000) },
        signup.cookie,
      );
      expect(res.status).toBe(413);
      expect(ranCount(server)).toBe(before);
    });

    it("a form made inside the component is found and posts", async () => {
      const inner = await open(server.origin, "/inner", signup.cookie);
      const res = await post(
        server.origin,
        "/inner",
        { _fast_action: inner.actionId, _csrf: signup.token, ...VALID },
        signup.cookie,
      );
      expect(res.status).toBe(303);
      const bad = await post(
        server.origin,
        "/inner",
        { _fast_action: inner.actionId, _csrf: signup.token, ...VALID, handle: "x" },
        signup.cookie,
      );
      expect(bad.status).toBe(422);
      expect(withoutDevTags(await bad.text())).toMatch(/<input value="x" name="handle"/);
    });

    it("a loader that reads the posted body still can, on every render of the post", async () => {
      const reads = await open(server.origin, "/reads", signup.cookie);
      const res = await post(
        server.origin,
        "/reads",
        { _fast_action: reads.actionId, _csrf: signup.token, ...VALID, handle: "zz" },
        signup.cookie,
      );
      expect(res.status).toBe(422);
      expect(withoutDevTags(await res.text())).toMatch(/loader saw (<!--[^>]*-->)?zz/);
    });

    it("a 422 re-render asked for compressed is sent uncompressed and private", async () => {
      const res = await fetch(`${server.origin}/signup`, {
        method: "POST",
        redirect: "manual",
        decompress: false,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "accept-encoding": "gzip, br",
          cookie: signup.cookie,
        },
        body: new URLSearchParams({
          _fast_action: signup.actionId,
          _csrf: signup.token,
          ...VALID,
          handle: "x".repeat(2) + " ".repeat(10),
          email: "nope ".repeat(200),
        }).toString(),
      } as RequestInit);
      expect(res.status).toBe(422);
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(withoutDevTags(await res.text())).toContain(signup.token);
    });

    it("a posted </script> stays text: in the input and in the hydration state", async () => {
      const attack = "</script><script>alert(1)</script>";
      const res = await post(
        server.origin,
        "/signup",
        { _fast_action: signup.actionId, _csrf: signup.token, ...VALID, email: attack },
        signup.cookie,
      );
      expect(res.status).toBe(422);
      const html = withoutDevTags(await res.text());
      const scripts: string[] = [];
      let emailValue = null as string | null;
      let stateText = "";
      // oxlint-disable-next-line no-undef -- a Bun global, declared by bun-types
      new HTMLRewriter()
        .on("script", {
          element(el) {
            scripts.push(el.getAttribute("id") ?? el.getAttribute("src") ?? "inline");
          },
        })
        .on('input[name="email"]', {
          element(el) {
            emailValue = el.getAttribute("value");
          },
        })
        .on("script#fast-state", {
          text(chunk) {
            stateText += chunk.text;
          },
        })
        .transform(html);
      expect(emailValue?.replaceAll("&lt;", "<").replaceAll("&gt;", ">")).toBe(attack);
      // No script element came from the value: the page's own scripts only.
      expect(scripts.filter((s) => s === "inline").length).toBe(
        (signup.html.match(/<script(?![^>]*\bsrc=)(?![^>]*id="fast-state")[^>]*>/g) ?? []).length,
      );
      expect(stateText).not.toContain("</script>");
      expect(stateText).toContain("\\u003c/script>");
    });

    for (const mode of ["isr", "ppr"]) {
      it(`two visitors of a ${mode} page get their own CSRF tokens`, async () => {
        const first = await open(server.origin, `/${mode}`);
        const second = await open(server.origin, `/${mode}`);
        expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(second.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(first.token).not.toBe(second.token);
        expect(first.headers.get("x-fast-cache")).not.toBe("HIT");
        expect(second.headers.get("x-fast-cache")).not.toBe("HIT");
      });
    }

    it("a page post that is not a form keeps its 405", async () => {
      const res = await fetch(`${server.origin}/signup`, { method: "POST" });
      expect(res.status).toBe(405);
    });

    for (const mode of ["static", "isr", "ppr"]) {
      it(`a ${mode} page answers a post with a fresh render, never cached`, async () => {
        const first = await open(server.origin, `/${mode}`, signup.cookie);
        expect(first.actionId).toBe(signup.actionId);
        expect(first.token).toBe(signup.token);
        const res = await post(
          server.origin,
          `/${mode}`,
          { _fast_action: first.actionId, _csrf: signup.token, ...VALID, handle: "no" },
          signup.cookie,
        );
        expect(res.status).toBe(422);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(res.headers.get("x-fast-cache")).not.toBe("HIT");
        expect(withoutDevTags(await res.text())).toMatch(/<input value="no" name="handle"/);
        // The posted values never reach another visitor.
        const after = await open(server.origin, `/${mode}`);
        expect(after.html).not.toContain('value="no"');
        expect(after.html).toMatch(/<input value="" name="handle"/);
        const ok = await post(
          server.origin,
          `/${mode}`,
          { _fast_action: first.actionId, _csrf: signup.token, ...VALID },
          signup.cookie,
        );
        expect(ok.status).toBe(303);
      });
    }
  });
}
