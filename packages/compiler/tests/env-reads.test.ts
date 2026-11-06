import { describe, expect, it } from "bun:test";

import { inlineEnvReads, stripServerExports } from "../src/index";

// PRD-129 FR3: in browser-bound code, env.PUBLIC_* reads become their values, and a read
// of a server key fails the compile, naming the file, line and key.

const OPTIONS = {
  isEnvModule: (specifier: string) => specifier === "../env" || specifier === "~/env",
  client: {
    PUBLIC_API_URL: "https://api.example",
    PUBLIC_FLAG: true,
    PUBLIC_LIMIT: 25,
    PUBLIC_OPTIONAL: undefined,
  },
  serverKeys: ["DATABASE_URL", "SESSION_SECRET"],
};

function inline(source: string, file = "routes/index.tsx"): string {
  return inlineEnvReads(file, source, OPTIONS).code;
}

function failure(source: string, file = "routes/index.tsx"): string {
  try {
    inlineEnvReads(file, source, OPTIONS);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a compile error");
}

// ---------------------------------------------------------------------------
// Task 3: inlining PUBLIC_ keys
// ---------------------------------------------------------------------------

describe("inlineEnvReads(): client keys", () => {
  it("replaces a client key read with its value", () => {
    const out = inline(`import { env } from "../env";
export default function Home() {
  return <a href={env.PUBLIC_API_URL}>api</a>;
}
`);
    expect(out).toContain(`href={"https://api.example"}`);
    expect(out).not.toContain("env.PUBLIC_API_URL");
  });

  it("inlines booleans, numbers and undefined as literals", () => {
    const out = inline(`import { env } from "../env";
const a = env.PUBLIC_FLAG;
const b = env.PUBLIC_LIMIT;
const c = env.PUBLIC_OPTIONAL;
`);
    expect(out).toContain("const a = true;");
    expect(out).toContain("const b = 25;");
    expect(out).toContain("const c = (void 0);");
  });

  it("follows an aliased import and a computed string key", () => {
    const out = inline(`import { env as config } from "~/env";
const a = config["PUBLIC_API_URL"];
const b = config?.PUBLIC_LIMIT;
`);
    expect(out).toContain(`const a = "https://api.example";`);
    expect(out).toContain("const b = 25;");
  });

  it("keeps every line where it was", () => {
    const source = `import { env } from "../env";\nconst a = env.PUBLIC_API_URL;\nconst b = 1;\n`;
    expect(inline(source).split("\n")).toHaveLength(source.split("\n").length);
  });

  it("leaves a module that does not import env.ts as it was", () => {
    const source = `import { env } from "./somewhere-else";\nconst a = env.DATABASE_URL;\n`;
    expect(inline(source)).toBe(source);
  });

  it("ignores a type-only import", () => {
    const source = `import type { env } from "../env";\ntype E = typeof env.DATABASE_URL;\n`;
    expect(inline(source)).toBe(source);
  });

  it("leaves an unknown key and an assignment target alone", () => {
    const out = inline(`import { env } from "../env";
const a = env.NOT_DECLARED;
env.PUBLIC_FLAG = false;
`);
    expect(out).toContain("env.NOT_DECLARED");
    expect(out).toContain("env.PUBLIC_FLAG = false;");
  });

  it("escapes a value that would close a script", () => {
    const out = inlineEnvReads(
      "routes/index.tsx",
      `import { env } from "../env";\nconst a = env.PUBLIC_API_URL;\n`,
      { ...OPTIONS, client: { PUBLIC_API_URL: "</script><script>alert(1)" } },
    ).code;
    expect(out).not.toContain("</script>");
  });
});

// ---------------------------------------------------------------------------
// Task 3: server keys in browser code
// ---------------------------------------------------------------------------

describe("inlineEnvReads(): server keys fail the compile", () => {
  it("names the file, line, column and key", () => {
    const message = failure(`import { env } from "../env";

export default function Home() {
  return <p>{env.DATABASE_URL}</p>;
}
`);
    expect(message).toContain("routes/index.tsx:4:14: env.DATABASE_URL");
    expect(message).toContain("is a server variable");
    expect(message).toContain("loader");
  });

  it("lists every server read at once", () => {
    const message = failure(`import { env } from "../env";
const a = env.DATABASE_URL;
const b = env["SESSION_SECRET"];
`);
    expect(message).toContain("routes/index.tsx:2:11: env.DATABASE_URL");
    expect(message).toContain("routes/index.tsx:3:11: env.SESSION_SECRET");
  });

  it("catches a destructured server key", () => {
    const message = failure(`import { env } from "../env";
const { PUBLIC_FLAG, SESSION_SECRET: secret } = env;
`);
    expect(message).toContain("routes/index.tsx:2:22: env.SESSION_SECRET");
  });

  it("a read inside a loader or a handler is server-only once they are stripped", () => {
    const page = `import { env } from "../env";

export async function loader() {
  return { url: env.DATABASE_URL };
}

export function POST() {
  return new Response(env.SESSION_SECRET);
}

export default function Home() {
  return <p>{env.PUBLIC_API_URL}</p>;
}
`;
    expect(failure(page)).toContain("env.DATABASE_URL");
    const stripped = stripServerExports("routes/index.tsx", page).code;
    const out = inlineEnvReads("routes/index.tsx", stripped, OPTIONS).code;
    expect(out).toContain(`{"https://api.example"}`);
    expect(out).not.toContain("DATABASE_URL");
  });
});

// ---------------------------------------------------------------------------
// Review 3: the shapes the check can see statically
// ---------------------------------------------------------------------------

describe("inlineEnvReads(): namespace imports, aliases and re-exports", () => {
  it("inlines a client key read through a namespace import", () => {
    const out = inline(`import * as config from "../env";
const a = config.env.PUBLIC_API_URL;
const b = config.env["PUBLIC_LIMIT"];
`);
    expect(out).toContain(`const a = "https://api.example";`);
    expect(out).toContain("const b = 25;");
  });

  it("a server key read through a namespace import fails, naming file and line", () => {
    const message = failure(`import * as config from "../env";

const a = config.env.DATABASE_URL;
const { SESSION_SECRET } = config.env;
`);
    expect(message).toContain("routes/index.tsx:3:11: env.DATABASE_URL is a server variable");
    expect(message).toContain("routes/index.tsx:4:9: env.SESSION_SECRET is a server variable");
  });

  it("a server key destructured through an alias fails", () => {
    const message = failure(`import { env as e } from "../env";
const { DATABASE_URL: url } = e;
`);
    expect(message).toContain("routes/index.tsx:2:9: env.DATABASE_URL is a server variable");
  });

  it("re-exporting env from browser code fails: its reads could not be followed", () => {
    for (const source of [
      `export { env } from "../env";\n`,
      `export { env as settings } from "../env";\n`,
      `export * from "../env";\n`,
      `import { env } from "../env";\nexport { env };\n`,
    ]) {
      const message = failure(source, "lib/config.ts");
      expect(message, source).toMatch(/lib\/config\.ts:\d+:\d+: re-exports env/);
    }
  });

  it("a computed key, the whole object and a dynamic import pass: env.ts ships client keys only", () => {
    const source = `import { env } from "../env";
const key = "DATABASE_URL";
const a = env[key];
const b = JSON.stringify(env);
const c = import("../env").then((m) => m.env.DATABASE_URL);
`;
    expect(inline(source)).toBe(source);
  });
});
