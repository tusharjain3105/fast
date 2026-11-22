import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type CrossOriginOpenerPolicyValue,
  type CrossOriginResourcePolicyValue,
  defineConfig,
  type FastAppConfig,
  type FastAppIconsConfig,
  type FastAutoPatchConfig,
  type FastCacheConfig,
  type FastConfig,
  type FastCspConfig,
  type FastDevConfig,
  type FastFlowsConfig,
  type FastHstsConfig,
  type FastIconsConfig,
  type FastPublicMemoryConfig,
  type FastRenderConfig,
  type FastRoutesConfig,
  type FastSecurityConfig,
  type FastSecurityHeadersConfig,
  type FastSecurityJsonConfig,
  type FastSeoConfig,
  type FastServerConfig,
  type FastSsrConfig,
  type FastStudioConfig,
  type FastValidationConfig,
  type PermissionsFeature,
  type ReferrerPolicyValue,
} from "../../src/config";
import {
  CONFIG_KEY_PATHS,
  CONFIG_KEYS,
  type ConfigKeyPath,
  OPENER_POLICIES,
  PERMISSIONS_FEATURES,
  REFERRER_POLICIES,
  RESOURCE_POLICIES,
} from "../../src/config/keys";

const REPO = join(import.meta.dir, "..", "..", "..", "..");

function source(rel: string): string {
  return readFileSync(join(REPO, rel), "utf8");
}

function matchesOf(text: string, pattern: RegExp): string[][] {
  return [...text.matchAll(pattern)].map((match) => match.slice(1));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(REPO, dir), { recursive: true, encoding: "utf8" })
    .filter((rel) => /\.(ts|tsx)$/.test(rel) && !rel.endsWith(".d.ts"))
    .map((rel) => join(dir, rel));
}

// The variables the CLI's readers hold a config block in, and the block each one is.
const BLOCK_VARIABLES: Record<string, string> = {
  cache: "cache",
  dev: "dev",
  icons: "icons",
  limits: "publicMaxMemoryBytes",
  routes: "routes",
  server: "server",
  ssr: "ssr",
  render: "render",
  studio: "studio",
  flows: "flows",
  security: "security",
  seo: "seo",
  app: "app",
  appIcons: "app.icons",
  csp: "security.csp",
  headers: "security.headers",
  hsts: "security.headers.hsts",
  json: "security.json",
  autoPatch: "security.autoPatch",
  validation: "validation",
};

// Every config key the CLI reads: a top-level read through `fastConfig` or a reader's
// `config` parameter, and a field read off a block variable cast to its shape.
function keysReadByCli(): Set<string> {
  const topLevel = /(?<![\w$.])(?:fastConfig|config)\?\.([A-Za-z_$][\w$]*)/g;
  const blockNames = Object.keys(BLOCK_VARIABLES).join("|");
  const castField = new RegExp(
    `\\((${blockNames})\\s+as\\s+[^)]*\\)\\??\\.([A-Za-z_$][\\w$]*)`,
    "g",
  );
  const read = new Set<string>();
  for (const file of sourceFiles("packages/cli/src")) {
    const text = source(file);
    for (const [key] of matchesOf(text, topLevel)) read.add(key ?? "");
    for (const [variable, field] of matchesOf(text, castField)) {
      read.add(`${BLOCK_VARIABLES[variable ?? ""] ?? ""}.${field ?? ""}`);
    }
  }
  return read;
}

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type TopLevel = Exclude<ConfigKeyPath, `${string}.${string}`>;
type FieldsOf<P extends string> = ConfigKeyPath extends infer K
  ? K extends `${P}.${infer F}`
    ? Exclude<F, `${string}.${string}`>
    : never
  : never;

// ---------------------------------------------------------------------------
// Task 1: FastConfig and defineConfig
// ---------------------------------------------------------------------------

describe("defineConfig(): the typed config", () => {
  it("returns the object it is given", () => {
    const config: FastConfig = { title: "My App", lang: "en", publicDir: "public" };
    expect(defineConfig(config)).toBe(config);
  });

  it("is exported from @fast/core/config", () => {
    const pkg = JSON.parse(source("packages/core/package.json")) as {
      exports: Record<string, unknown>;
    };
    expect(pkg.exports["./config"]).toBe("./src/config/index.ts");
  });
});

describe("CONFIG_KEYS: the list matches what the CLI reads", () => {
  it("lists every key the CLI reads from fast.config.ts", () => {
    const read = keysReadByCli();
    const unlisted = [...read].filter((path) => !CONFIG_KEY_PATHS.has(path));
    expect(unlisted).toEqual([]);
  });

  it("lists nothing the CLI no longer reads", () => {
    const read = keysReadByCli();
    const stale = CONFIG_KEYS.map((entry) => entry.path).filter((path) => !read.has(path));
    expect(stale).toEqual([]);
  });

  it("names each key once, after its block", () => {
    expect(CONFIG_KEY_PATHS.size).toBe(CONFIG_KEYS.length);
    for (const entry of CONFIG_KEYS) {
      const dot = entry.path.lastIndexOf(".");
      if (dot !== -1) expect(CONFIG_KEY_PATHS.has(entry.path.slice(0, dot))).toBe(true);
    }
  });
});

describe("FastConfig: one documented member per listed key", () => {
  it("has exactly the listed keys as members, at every depth", () => {
    const top: Equal<keyof FastConfig, TopLevel> = true;
    const server: Equal<keyof FastServerConfig, FieldsOf<"server">> = true;
    const cache: Equal<keyof FastCacheConfig, FieldsOf<"cache">> = true;
    const dev: Equal<keyof FastDevConfig, FieldsOf<"dev">> = true;
    const ssr: Equal<keyof FastSsrConfig, FieldsOf<"ssr">> = true;
    const render: Equal<keyof FastRenderConfig, FieldsOf<"render">> = true;
    const routes: Equal<keyof FastRoutesConfig, FieldsOf<"routes">> = true;
    const studio: Equal<keyof FastStudioConfig, FieldsOf<"studio">> = true;
    const flows: Equal<keyof FastFlowsConfig, FieldsOf<"flows">> = true;
    const memory: Equal<keyof FastPublicMemoryConfig, FieldsOf<"publicMaxMemoryBytes">> = true;
    const icons: Equal<keyof FastIconsConfig, FieldsOf<"icons">> = true;
    const security: Equal<keyof FastSecurityConfig, FieldsOf<"security">> = true;
    const csp: Equal<keyof FastCspConfig, FieldsOf<"security.csp">> = true;
    const headers: Equal<keyof FastSecurityHeadersConfig, FieldsOf<"security.headers">> = true;
    const hsts: Equal<keyof FastHstsConfig, FieldsOf<"security.headers.hsts">> = true;
    const json: Equal<keyof FastSecurityJsonConfig, FieldsOf<"security.json">> = true;
    const autoPatch: Equal<keyof FastAutoPatchConfig, FieldsOf<"security.autoPatch">> = true;
    const validation: Equal<keyof FastValidationConfig, FieldsOf<"validation">> = true;
    const seo: Equal<keyof FastSeoConfig, FieldsOf<"seo">> = true;
    const app: Equal<keyof FastAppConfig, FieldsOf<"app">> = true;
    const appIcons: Equal<keyof FastAppIconsConfig, FieldsOf<"app.icons">> = true;
    expect([top, server, cache, dev, ssr, render, routes, studio, flows, memory]).not.toContain(
      false,
    );
    expect(icons).toBe(true);
    expect([
      security,
      csp,
      headers,
      hsts,
      json,
      autoPatch,
      validation,
      seo,
      app,
      appIcons,
    ]).not.toContain(false);
  });

  it("the literal unions are the values the validator accepts", () => {
    const referrer: Equal<ReferrerPolicyValue, (typeof REFERRER_POLICIES)[number]> = true;
    const opener: Equal<CrossOriginOpenerPolicyValue, (typeof OPENER_POLICIES)[number]> = true;
    const resource: Equal<CrossOriginResourcePolicyValue, (typeof RESOURCE_POLICIES)[number]> =
      true;
    const features: Equal<PermissionsFeature, (typeof PERMISSIONS_FEATURES)[number]> = true;
    expect([referrer, opener, resource, features]).not.toContain(false);
  });

  it("documents each member with its default from the list", () => {
    const text = source("packages/core/src/config/index.ts");
    const undocumented = CONFIG_KEYS.filter((entry) => {
      const name = entry.path.split(".").at(-1) ?? "";
      const member = new RegExp(`\\*/\\s*${name}\\?:`, "g");
      return ![...text.matchAll(member)].some((match) => {
        const doc = text.slice(text.lastIndexOf("/**", match.index), match.index);
        return doc.includes(`Default: ${entry.defaultText}\n`);
      });
    });
    expect(undocumented.map((entry) => entry.path)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 5: the docs reference table is the list
// ---------------------------------------------------------------------------

const DOC = "docs/tooling/config.mdx";

function expectedTable(): string {
  const rows = CONFIG_KEYS.map(
    (entry) => `| \`${entry.path}\` | ${entry.type} | ${entry.defaultText} | ${entry.summary} |`,
  );
  return ["| Key | Type | Default | What it does |", "|---|---|---|---|", ...rows].join("\n");
}

describe("docs: the fast.config.ts reference table", () => {
  it("matches CONFIG_KEYS row for row", () => {
    const text = source(DOC);
    const start = text.indexOf("| Key | Type | Default | What it does |");
    expect(start).toBeGreaterThan(-1);
    const end = text.indexOf("\n\n", start);
    expect(text.slice(start, end === -1 ? undefined : end)).toBe(expectedTable());
  });

  it("shows defineConfig from @fast/core/config", () => {
    expect(source(DOC)).toContain('import { defineConfig } from "@fast/core/config";');
  });
});
