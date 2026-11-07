import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkAppIconFiles, readAppConfig } from "../src/app-manifest";
import { isInvalidConfig, resolvedConfigRows, validateFastConfig } from "../src/config";
import { buildApp, writeApp } from "./helpers/app-server";

// PRD-128 task 1: the app block of fast.config.ts.

function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, process.cwd());
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

function iconMessageOf(config: Record<string, unknown>, projectPath: string): string {
  try {
    checkAppIconFiles(config, projectPath);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

const FULL = {
  name: "My App",
  shortName: "App",
  themeColor: "#0f172a",
  backgroundColor: "#ffffff",
  icons: {
    svg: "/icon.svg",
    png192: "/icon-192.png",
    png512: "/icon-512.png",
    apple: "/apple-touch-icon.png",
  },
};

// ---------------------------------------------------------------------------
// Task 1: config validation
// ---------------------------------------------------------------------------

describe("validateFastConfig(): the app block", () => {
  it("accepts every app key at a valid value", () => {
    const config = { app: FULL };
    expect(validateFastConfig(config, process.cwd())).toBe(config);
    expect(messageOf({ app: {} })).toBe("");
    expect(messageOf({ app: { icons: {} } })).toBe("");
  });

  it("accepts the CSS color forms", () => {
    for (const color of [
      "#fff",
      "#ffff",
      "#0F172A",
      "#0f172a80",
      "rebeccapurple",
      "White",
      "transparent",
      "rgb(15 23 42)",
      "rgba(15, 23, 42, 0.5)",
      "hsl(222 47% 11%)",
      "oklch(0.21 0.04 265.75)",
      "oklch(0.5 0.1 200)",
      "rgb(1 2 3 / 50%)",
      "hsla(222, 47%, 11%, 0.5)",
      "color(display-p3 1 0 0)",
    ]) {
      expect(messageOf({ app: { themeColor: color, backgroundColor: color } })).toBe("");
    }
  });

  it("refuses a value that is not a CSS color, naming the key", () => {
    for (const bad of [
      "#ggg",
      "#12345",
      "blurple",
      "red;",
      '"><script>',
      "url(x)",
      "",
      5,
      "rgb()",
      "color()",
      "rgb( )",
      "rgb(\n)",
      "rgb(1\n2 3)",
      "rgb(--x)",
      "hsl(none none none)",
    ]) {
      expect(messageOf({ app: { themeColor: bad } })).toBe(
        `fast.config.ts app.themeColor must be a CSS color, such as "#0f172a", not ${JSON.stringify(bad)}.`,
      );
    }
    expect(messageOf({ app: { backgroundColor: "nope" } })).toContain(
      "fast.config.ts app.backgroundColor must be a CSS color",
    );
  });

  it("names the key and the type for a wrong value", () => {
    expect(messageOf({ app: true })).toBe("fast.config.ts: app must be an object, not true.");
    expect(messageOf({ app: { name: 1 } })).toBe(
      "fast.config.ts: app.name must be a string, not 1.",
    );
    expect(messageOf({ app: { icons: "/icon.svg" } })).toBe(
      'fast.config.ts: app.icons must be an object, not "/icon.svg".',
    );
  });

  it("refuses an unknown app or icon key with a suggestion", () => {
    expect(messageOf({ app: { shortname: "x" } })).toBe(
      'fast.config.ts: unknown key "app.shortname". Did you mean "app.shortName"?',
    );
    expect(messageOf({ app: { icons: { png180: "/x.png" } } })).toContain(
      'unknown key "app.icons.png180"',
    );
  });

  it("refuses an icon that is not a same-origin path inside public/", () => {
    for (const bad of [
      "icon.svg",
      "//cdn.example.com/icon.svg",
      "https://cdn.example.com/icon.svg",
      "javascript:alert(1)//.svg",
      "/../secret.svg",
      "/a/../../secret.svg",
      "/./icon.svg",
      "/.hidden/icon.svg",
      "/a\\b.svg",
      "/icon.svg?v=1",
      '/"><script>.svg',
      "/",
      5,
    ]) {
      expect(messageOf({ app: { icons: { svg: bad } } })).toBe(
        `fast.config.ts app.icons.svg must be a path in public/, such as "/icon.svg", not ${JSON.stringify(bad)}.`,
      );
    }
  });

  it("refuses an icon of the wrong file type", () => {
    expect(messageOf({ app: { icons: { svg: "/icon.png" } } })).toBe(
      'fast.config.ts app.icons.svg must be a .svg file, not "/icon.png".',
    );
    for (const key of ["png192", "png512", "apple"]) {
      expect(messageOf({ app: { icons: { [key]: "/icon.svg" } } })).toBe(
        `fast.config.ts app.icons.${key} must be a .png file, not "/icon.svg".`,
      );
    }
  });

  it("fast config shows the app keys", () => {
    const rows = resolvedConfigRows({ app: { name: "My App" } });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    expect(byKey.get("app.name")).toEqual({ key: "app.name", value: "My App", source: "file" });
    expect(byKey.get("app.icons.svg")?.source).toBe("default");
  });
});

describe("checkAppIconFiles(): each listed icon exists in public/", () => {
  let dir: string;

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-app-icons-")));
    mkdirSync(join(dir, "public", "icons"), { recursive: true });
    mkdirSync(join(dir, "static"), { recursive: true });
    writeFileSync(join(dir, "public", "icon.svg"), "<svg/>");
    writeFileSync(join(dir, "public", "icons", "192.png"), "png");
    writeFileSync(join(dir, "static", "icon.svg"), "<svg/>");
    mkdirSync(join(dir, "public", "folder.png"));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("passes when every listed file is there, or with no app block", () => {
    const config = { app: { icons: { svg: "/icon.svg", png192: "/icons/192.png" } } };
    expect(iconMessageOf(config, dir)).toBe("");
    expect(iconMessageOf({}, dir)).toBe("");
    expect(iconMessageOf({ app: {} }, dir)).toBe("");
  });

  it("names the key and the path of a missing file", () => {
    expect(iconMessageOf({ app: { icons: { png512: "/icon-512.png" } } }, dir)).toBe(
      'fast.config.ts app.icons.png512 names "/icon-512.png", which is not a file in public/.',
    );
  });

  it("a folder is not a file", () => {
    expect(iconMessageOf({ app: { icons: { apple: "/folder.png" } } }, dir)).toBe(
      'fast.config.ts app.icons.apple names "/folder.png", which is not a file in public/.',
    );
  });

  it("looks in the configured publicDir, and refuses icons with publicDir false", () => {
    expect(iconMessageOf({ publicDir: "static", app: { icons: { svg: "/icon.svg" } } }, dir)).toBe(
      "",
    );
    expect(
      iconMessageOf({ publicDir: "static", app: { icons: { png192: "/icons/192.png" } } }, dir),
    ).toBe(
      'fast.config.ts app.icons.png192 names "/icons/192.png", which is not a file in static/.',
    );
    expect(iconMessageOf({ publicDir: false, app: { icons: { svg: "/icon.svg" } } }, dir)).toBe(
      'fast.config.ts app.icons.svg names "/icon.svg", but publicDir is false, so there is no public folder to serve it from.',
    );
  });
});

describe("readAppConfig(): the block as the server uses it", () => {
  it("is null with no app block", () => {
    expect(readAppConfig(undefined)).toBeNull();
    expect(readAppConfig({ title: "x" })).toBeNull();
  });

  it("reads every value", () => {
    expect(readAppConfig({ app: FULL })).toEqual({
      name: "My App",
      shortName: "App",
      themeColor: "#0f172a",
      backgroundColor: "#ffffff",
      icons: FULL.icons,
    });
  });

  it("name falls back to the title, and shortName to the name", () => {
    expect(readAppConfig({ title: "Titled", app: {} })).toEqual({
      name: "Titled",
      shortName: "Titled",
      icons: {},
    });
    expect(readAppConfig({ app: {} })).toEqual({ icons: {} });
  });
});

describe("fast dev and fast build: a missing icon stops the command", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("app-missing-icon", {
      "fast.config.ts": `export default { app: { name: "X", icons: { svg: "/icon.svg", apple: "/apple-touch-icon.png" } } };\n`,
      "public/icon.svg": "<svg/>",
      "routes/index.tsx": "export default function Home() { return <p>home</p>; }\n",
    });
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build fails naming the key and the path", () => {
    const built = buildApp(dir);
    expect(built.exitCode).not.toBe(0);
    expect(built.output).toContain(
      'fast.config.ts app.icons.apple names "/apple-touch-icon.png", which is not a file in public/.',
    );
  });

  it("fast dev fails naming the key and the path", async () => {
    const proc = Bun.spawn(
      ["bun", join(import.meta.dir, "..", "src", "index.ts"), "dev", "--port", "0"],
      {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const code = await proc.exited;
    const output =
      (await new Response(proc.stdout).text()) + (await new Response(proc.stderr).text());
    expect(code).not.toBe(0);
    expect(output).toContain(
      'fast.config.ts app.icons.apple names "/apple-touch-icon.png", which is not a file in public/.',
    );
  }, 30_000);
});
