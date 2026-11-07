import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkAppIconFiles } from "../src/app-manifest";
import { isInvalidConfig } from "../src/config";

// PRD-128 review 4: the icon check agrees with what the public folder serves, which needs the
// exact spelling of each segment and refuses a link that leads out of the folder.

function iconMessageOf(icons: Record<string, string>, projectPath: string): string {
  try {
    checkAppIconFiles({ app: { icons } }, projectPath);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

describe("checkAppIconFiles(): what the public folder serves", () => {
  let dir: string;

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-app-icon-files-")));
    mkdirSync(join(dir, "public", "Img"), { recursive: true });
    writeFileSync(join(dir, "public", "Icon.svg"), "<svg/>");
    writeFileSync(join(dir, "public", "Img", "a.png"), "png");
    writeFileSync(join(dir, "public", "inside.png"), "png");
    writeFileSync(join(dir, "secret.svg"), "<svg/>");
    symlinkSync(join(dir, "secret.svg"), join(dir, "public", "out.svg"));
    symlinkSync(join(dir, "public", "inside.png"), join(dir, "public", "linked.png"));
    mkdirSync(join(dir, "elsewhere"));
    writeFileSync(join(dir, "elsewhere", "b.png"), "png");
    symlinkSync(join(dir, "elsewhere"), join(dir, "public", "away"));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("accepts the exact spelling", () => {
    expect(iconMessageOf({ svg: "/Icon.svg", png192: "/Img/a.png" }, dir)).toBe("");
  });

  it("refuses another case of the file name, naming the key and the path", () => {
    expect(iconMessageOf({ svg: "/icon.svg" }, dir)).toBe(
      'fast.config.ts app.icons.svg names "/icon.svg", which is not a file in public/.',
    );
  });

  it("refuses another case of a folder", () => {
    expect(iconMessageOf({ png192: "/img/a.png" }, dir)).toBe(
      'fast.config.ts app.icons.png192 names "/img/a.png", which is not a file in public/.',
    );
  });

  it("refuses a link to a file outside public/", () => {
    expect(iconMessageOf({ svg: "/out.svg" }, dir)).toBe(
      'fast.config.ts app.icons.svg names "/out.svg", which links outside public/.',
    );
  });

  it("refuses a file under a linked folder outside public/", () => {
    expect(iconMessageOf({ png512: "/away/b.png" }, dir)).toBe(
      'fast.config.ts app.icons.png512 names "/away/b.png", which links outside public/.',
    );
  });

  it("accepts a link that stays inside public/", () => {
    expect(iconMessageOf({ apple: "/linked.png" }, dir)).toBe("");
  });
});
