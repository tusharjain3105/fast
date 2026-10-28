import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-145 follow-up (user decision 7a): route() body schemas take form and text bodies on
// the real request path of fast dev and fast start, after the body cap and CSRF.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const CORE_MODULES = join(REPO, "packages", "core", "node_modules");

const ZOD = `import { route } from "@fast/core/server";\nimport { z } from "zod";\n`;

// validation is left at "required": fast build passing is part of what is tested.
const APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/form.tsx":
    `import { CSRF_FIELD, csrfToken } from "@fast/core/server";\n` +
    `export function loader() { return { token: csrfToken() }; }\n` +
    `export default function Form({ data }) {\n` +
    `  return (<form method="post" action="/api/riffs"><input type="hidden" name={CSRF_FIELD} value={data.token} /></form>);\n` +
    `}\n`,
  // Strict, so a CSRF field reaching the schema would be a 422.
  "routes/api/riffs.ts":
    `${ZOD}export const POST = route(\n` +
    `  { body: z.strictObject({\n` +
    `    title: z.string().trim().min(1),\n` +
    `    bpm: z.coerce.number().int().min(40),\n` +
    `    tag: z.array(z.string()).optional(),\n` +
    `    public: z.coerce.boolean(),\n` +
    `    audio: z.instanceof(File).optional(),\n` +
    `  }) },\n` +
    `  ({ body }) => {\n` +
    `    console.log("FORM HANDLER RAN");\n` +
    `    const { audio, ...rest } = body;\n` +
    `    return { ...rest, audio: audio ? { name: audio.name, size: audio.size } : null };\n` +
    `  },\n` +
    `);\n`,
  "routes/api/valibot.ts":
    `import { route } from "@fast/core/server";\nimport * as v from "valibot";\n` +
    `export const POST = route(\n` +
    `  { body: v.strictObject({ title: v.pipe(v.string(), v.minLength(1)), tag: v.array(v.string()) }) },\n` +
    `  ({ body }) => body,\n` +
    `);\n`,
  "routes/api/arktype.ts":
    `import { route } from "@fast/core/server";\nimport { type } from "arktype";\n` +
    `export const POST = route(\n` +
    `  { body: type({ "+": "reject", title: "string > 0", tag: "string[]" }) },\n` +
    `  ({ body }) => ({ title: body.title, tag: body.tag }),\n` +
    `);\n`,
  "routes/api/note.ts": `${ZOD}export const POST = route({ body: z.string().min(1).max(50) }, ({ body }) => ({ note: body }));\n`,
  // The build-check rule: a body schema covers reading the request directly.
  "routes/api/raw.ts":
    `${ZOD}export const POST = route(\n` +
    `  { body: z.object({ name: z.string().min(1) }) },\n` +
    `  async ({ request }) => ({ raw: (await request.formData()).get("name") }),\n` +
    `);\n`,
  "fast.config.ts": `export default { security: { bodyLimit: 4096, json: { maxKeys: 8, maxStringLength: 200 } } };\n`,
};

let root = "";
let dir = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-form-bodies-")));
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
  for (const library of ["zod", "valibot", "arktype"]) {
    symlinkSync(realpathSync(join(CORE_MODULES, library)), join(dir, "node_modules", library));
  }
  write("package.json", JSON.stringify({ name: "form-bodies", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(APP)) write(rel, body);
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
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
  const env = { ...process.env };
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
  return { origin: found, output: () => out, stop };
}

interface Issued {
  cookie: string;
  token: string;
}

async function issue(origin: string, command: "start" | "dev"): Promise<Issued> {
  const name = command === "start" ? "__Host-fast-csrf" : "fast-csrf";
  const response = await fetch(`${origin}/form`);
  const token = /name="_csrf" value="([^"]+)"/.exec(await response.text())?.[1] ?? "";
  expect(token).not.toBe("");
  return { cookie: `${name}=${token}`, token };
}

function send(
  origin: string,
  path: string,
  body: BodyInit,
  cookie: string,
  headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" },
): Promise<Response> {
  return fetch(origin + path, { method: "POST", headers: { ...headers, cookie }, body });
}

interface Problem {
  title: string;
  issues: Array<{ path: Array<string | number>; message: string }>;
}

async function problemOf(response: Response): Promise<Problem> {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  return (await response.json()) as Problem;
}

function multipart(fields: Array<[string, string | File]>): FormData {
  const form = new FormData();
  for (const [key, value] of fields) form.append(key, value);
  return form;
}

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command}: form and text bodies through route() body schemas`, () => {
    let server: Server;
    let issued: Issued;
    beforeAll(async () => {
      server = await serve(command);
      issued = await issue(server.origin, command);
    });
    afterAll(async () => {
      await server.stop();
    });

    it("a urlencoded form: coerced output, CSRF field stripped; a bad one is 422", async () => {
      const ok = await send(
        server.origin,
        "/api/riffs",
        `_csrf=${issued.token}&title=+Riff+&bpm=96&tag=a&tag=b&public=on`,
        issued.cookie,
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        title: "Riff",
        bpm: 96,
        tag: ["a", "b"],
        public: true,
        audio: null,
      });

      // An unchecked checkbox is absent: z.coerce.boolean() reads it as false.
      const unchecked = await send(
        server.origin,
        "/api/riffs",
        `_csrf=${issued.token}&title=Riff&bpm=96`,
        issued.cookie,
      );
      expect(await unchecked.json()).toMatchObject({ public: false });

      const bad = await send(
        server.origin,
        "/api/riffs",
        `_csrf=${issued.token}&title=&bpm=slow`,
        issued.cookie,
      );
      expect(bad.status).toBe(422);
      const problem = await problemOf(bad);
      expect(problem.title).toBe("Invalid input");
      expect(problem.issues.map((item) => item.path)).toEqual([
        ["body", "title"],
        ["body", "bpm"],
      ]);
    });

    it("a multipart form with a file and repeated keys", async () => {
      const form = multipart([
        ["_csrf", issued.token],
        ["title", "Riff"],
        ["bpm", "120"],
        ["tag", "a"],
        ["tag", "b"],
        ["audio", new File(["RIFFWAVE"], "riff.wav", { type: "audio/wav" })],
      ]);
      const ok = await send(server.origin, "/api/riffs", form, issued.cookie, {});
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({
        title: "Riff",
        bpm: 120,
        tag: ["a", "b"],
        public: false,
        audio: { name: "riff.wav", size: 8 },
      });
    });

    it("Valibot and ArkType, urlencoded and multipart", async () => {
      for (const path of ["/api/valibot", "/api/arktype"]) {
        const encoded = await send(
          server.origin,
          path,
          `_csrf=${issued.token}&title=T&tag=a&tag=b`,
          issued.cookie,
        );
        expect(encoded.status).toBe(200);
        expect(await encoded.json()).toEqual({ title: "T", tag: ["a", "b"] });

        const form = multipart([
          ["_csrf", issued.token],
          ["title", "M"],
          ["tag", "x"],
          ["tag", "y"],
        ]);
        const parts = await send(server.origin, path, form, issued.cookie, {});
        expect(await parts.json()).toEqual({ title: "M", tag: ["x", "y"] });

        const bad = await send(
          server.origin,
          path,
          `_csrf=${issued.token}&title=&tag=a&tag=b`,
          issued.cookie,
        );
        expect(bad.status).toBe(422);
        expect((await problemOf(bad)).issues[0]?.path).toEqual(["body", "title"]);
      }
    });

    it("text/plain passes the string", async () => {
      const headers = { "content-type": "text/plain", "x-fast-csrf": issued.token };
      const ok = await send(
        server.origin,
        "/api/note",
        "remember the milk",
        issued.cookie,
        headers,
      );
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ note: "remember the milk" });
      const long = await send(server.origin, "/api/note", "x".repeat(60), issued.cookie, headers);
      expect(long.status).toBe(422);
      expect((await problemOf(long)).issues[0]?.path).toEqual(["body"]);
    });

    it("the guard: prototype-key fields and the configured limits are a 400", async () => {
      for (const key of ["__proto__", "constructor", "prototype"]) {
        const refused = await send(
          server.origin,
          "/api/riffs",
          `_csrf=${issued.token}&title=Riff&bpm=96&${key}=x`,
          issued.cookie,
        );
        expect(refused.status).toBe(400);
        const problem = await problemOf(refused);
        expect(problem.title).toBe("Unreadable input");
        expect(problem.issues[0]?.path).toEqual(["body", key]);
      }

      const nine = Array.from({ length: 9 }, (_, index) => `k${index}=v`).join("&");
      const tooMany = await send(
        server.origin,
        "/api/riffs",
        `_csrf=${issued.token}&${nine}`,
        issued.cookie,
      );
      expect(tooMany.status).toBe(400);
      expect((await problemOf(tooMany)).issues[0]?.message).toBe("More than 8 keys in one object");

      const long = await send(
        server.origin,
        "/api/riffs",
        `_csrf=${issued.token}&title=${"x".repeat(201)}&bpm=96`,
        issued.cookie,
      );
      expect(long.status).toBe(400);
      expect((await problemOf(long)).issues[0]?.path).toEqual(["body", "title"]);
    });

    it("CSRF runs first: no token or a wrong one is a 403 and the handler never runs", async () => {
      const before = server.output().split("FORM HANDLER RAN").length;
      const none = await send(server.origin, "/api/riffs", "title=Riff&bpm=96", issued.cookie);
      expect(none.status).toBe(403);
      const wrong = await send(
        server.origin,
        "/api/riffs",
        `_csrf=${"x".repeat(43)}&title=Riff&bpm=96`,
        issued.cookie,
      );
      expect(wrong.status).toBe(403);
      const form = multipart([
        ["title", "Riff"],
        ["bpm", "96"],
      ]);
      expect((await send(server.origin, "/api/riffs", form, issued.cookie, {})).status).toBe(403);
      expect(server.output().split("FORM HANDLER RAN").length).toBe(before);
    });

    it("the body cap runs first: a large upload is a 413", async () => {
      const form = multipart([
        ["_csrf", issued.token],
        ["title", "Riff"],
        ["bpm", "96"],
        ["audio", new File(["x".repeat(8192)], "big.wav")],
      ]);
      const response = await send(server.origin, "/api/riffs", form, issued.cookie, {});
      expect(response.status).toBe(413);
    });

    it("a handler with a body schema may still read request.formData()", async () => {
      const ok = await send(
        server.origin,
        "/api/raw",
        `_csrf=${issued.token}&name=ada`,
        issued.cookie,
      );
      expect(await ok.json()).toEqual({ raw: "ada" });
      const bad = await send(
        server.origin,
        "/api/raw",
        `_csrf=${issued.token}&name=`,
        issued.cookie,
      );
      expect(bad.status).toBe(422);
    });

    it("a multipart body that cannot be parsed is a 400", async () => {
      const response = await send(server.origin, "/api/riffs", "garbage", issued.cookie, {
        "content-type": "multipart/form-data; boundary=nope",
        "x-fast-csrf": issued.token,
      });
      expect(response.status).toBe(400);
      expect((await problemOf(response)).title).toBe("Unreadable input");
    });
  });
}
