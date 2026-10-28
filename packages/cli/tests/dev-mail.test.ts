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

import type { DevMailRecord } from "../../core/src/flow";
import { createDevMailFile } from "../src/dev-mail-store";
import { createStudioHandler } from "../src/studio";

// PRD-151 task 4: the dev mail catcher stores what effects send under `fast dev` in
// .fast/dev-mail.jsonl, Studio lists it, and anywhere else devMail.send() throws.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-dev-mail-")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function record(n: number, over: Partial<DevMailRecord> = {}): DevMailRecord {
  return {
    id: `mail_${n}`,
    to: ["ada@example.com"],
    subject: `Message ${n}`,
    text: "hello",
    html: null,
    at: 1_000 + n,
    runId: null,
    flow: null,
    effect: null,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// Task 4: where caught mail is kept
// ---------------------------------------------------------------------------

describe("createDevMailFile(): .fast/dev-mail.jsonl", () => {
  it("nothing caught yet: no file and an empty list", () => {
    const mail = createDevMailFile(dir);
    expect(mail.list()).toEqual([]);
    expect(mail.hasMail()).toBe(false);
    expect(existsSync(join(dir, ".fast", "dev-mail.jsonl"))).toBe(false);
  });

  it("saves one JSON line per message and lists them newest first", () => {
    const mail = createDevMailFile(dir);
    mail.save(record(1));
    mail.save(record(2, { runId: "run_x", flow: "login", effect: "sendCode" }));
    expect(mail.list().map((m) => m.id)).toEqual(["mail_2", "mail_1"]);
    expect(mail.list()[0]).toMatchObject({ runId: "run_x", flow: "login" });
    const lines = readFileSync(join(dir, ".fast", "dev-mail.jsonl"), "utf8")
      .trim()
      .split("\n");
    expect(lines).toHaveLength(2);
    // A second process (a restart) reads what the first saved.
    expect(createDevMailFile(dir).list()).toHaveLength(2);
  });

  it("keeps the newest messages once the file grows past its limit", () => {
    const mail = createDevMailFile(dir, { keep: 3, trimAt: 5 });
    for (let n = 1; n <= 6; n++) mail.save(record(n));
    expect(mail.list().map((m) => m.id)).toEqual(["mail_6", "mail_5", "mail_4"]);
  });

  it("clear(): empties it", () => {
    const mail = createDevMailFile(dir);
    mail.save(record(1));
    mail.clear();
    expect(mail.list()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 4: Studio's Mail panel
// ---------------------------------------------------------------------------

describe("Studio Mail: the panel and its endpoints", () => {
  it("offered once there is mail, or when the app has flows; lists and clears", async () => {
    const file = createDevMailFile(dir);
    let flows = false;
    const handler = createStudioHandler({
      enabled: true,
      mail: { available: () => flows || file.hasMail(), list: file.list, clear: file.clear },
    });
    async function shell(): Promise<string> {
      return ((await handler(new Request("http://localhost:3000/__studio"))) as Response).text();
    }
    expect(await shell()).toContain('data-views=""');
    expect(
      ((await handler(new Request("http://localhost:3000/__studio/api/mail"))) as Response).status,
    ).toBe(404);
    flows = true;
    expect(await shell()).toContain('data-views="mail"');
    file.save(record(1, { runId: "run_x" }));
    const listed = (await (
      (await handler(new Request("http://localhost:3000/__studio/api/mail"))) as Response
    ).json()) as DevMailRecord[];
    expect(listed).toMatchObject([{ id: "mail_1", runId: "run_x" }]);
    await handler(new Request("http://localhost:3000/__studio/api/mail/clear", { method: "POST" }));
    expect(file.list()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 4: end to end, an effect's mail under fast dev and under fast start
// ---------------------------------------------------------------------------

function write(rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

function writeApp(): void {
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "dev-mail-app", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write("routes/index.tsx", "export default function Home() { return <p>home</p>; }\n");
  write(
    "flows/login.flow.ts",
    `import { devMail, flow } from "@fast/core/flow";\n` +
      `export const login = flow("login", {\n` +
      `  per: ({ email }: { email: string }) => email,\n` +
      `  initial: "code",\n` +
      `  effects: {\n` +
      `    sendCode: async ({ email }: { email: string }) => {\n` +
      `      await devMail.send({ to: email, subject: "Your code", text: "Your code is 123456" });\n` +
      `    },\n` +
      `  },\n` +
      `  states: { code: { enter: ({ data, effect }) => effect("sendCode", { email: String(data.email) }) } },\n` +
      `});\n`,
  );
  write(
    "routes/api/login.ts",
    `import { login } from "../../flows/login.flow";\n` +
      `export async function GET() {\n` +
      `  const run = await login.start({ email: "ada@example.com" });\n` +
      `  return { id: run.id };\n` +
      `}\n`,
  );
}

async function serve(
  command: "dev" | "start",
): Promise<{ origin: string; stop: () => Promise<void> }> {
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
  const stop = async (): Promise<void> => {
    proc.kill("SIGTERM");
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
  return { origin: found, stop };
}

async function waitFor<T>(read: () => Promise<T | null>, ms: number): Promise<T | null> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null) return value;
    await Bun.sleep(100);
  }
  return read();
}

describe("dev mail catcher: an effect's mail", () => {
  it("under fast dev: caught with its run id and listed in Studio", async () => {
    writeApp();
    const server = await serve("dev");
    try {
      const { id } = (await (await fetch(`${server.origin}/api/login`)).json()) as { id: string };
      const listed = await waitFor(async () => {
        const res = await fetch(`${server.origin}/__studio/api/mail`);
        const mail = (await res.json()) as DevMailRecord[];
        return mail.length > 0 ? mail : null;
      }, 6000);
      expect(listed).toMatchObject([
        {
          to: ["ada@example.com"],
          subject: "Your code",
          runId: id,
          flow: "login",
          effect: "sendCode",
        },
      ]);
      expect(readFileSync(join(dir, ".fast", "dev-mail.jsonl"), "utf8")).toContain(id);
    } finally {
      await server.stop();
    }
  }, 20_000);

  it("under fast start: devMail.send() throws, so the effect fails with the reason", async () => {
    writeApp();
    expect(Bun.spawnSync(["bun", CLI, "build"], { cwd: dir }).exitCode).toBe(0);
    const server = await serve("start");
    try {
      const { id } = (await (await fetch(`${server.origin}/api/login`)).json()) as { id: string };
      const shown = await waitFor(async () => {
        const result = Bun.spawnSync(["bun", CLI, "flows", "show", id, "--json"], { cwd: dir });
        const text = new TextDecoder().decode(result.stdout);
        return text.includes("only under `fast dev`") ? text : null;
      }, 8000);
      expect(shown).not.toBeNull();
    } finally {
      await server.stop();
    }
    expect(existsSync(join(dir, ".fast", "dev-mail.jsonl"))).toBe(false);
  }, 40_000);
});

describe("createDevMailFile(): reads only when the file changed", () => {
  it("sees a message another process appended, and parses nothing when unchanged", () => {
    const mail = createDevMailFile(dir);
    mail.save(record(1));
    expect(mail.list()).toHaveLength(1);
    const other = createDevMailFile(dir);
    other.save(record(2));
    expect(mail.list().map((m) => m.id)).toEqual(["mail_2", "mail_1"]);
    expect(mail.hasMail()).toBe(true);
    const parse = JSON.parse;
    let parses = 0;
    JSON.parse = ((text: string) => {
      parses += 1;
      return parse(text);
    }) as typeof JSON.parse;
    try {
      mail.list();
      mail.hasMail();
    } finally {
      JSON.parse = parse;
    }
    expect(parses).toBe(0);
  });
});
