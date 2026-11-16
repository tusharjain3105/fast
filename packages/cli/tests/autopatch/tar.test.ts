import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readPackageTarball, unpackPackageTarball } from "../../src/autopatch/tar";
import { packageTarball, tarOf } from "./tar-fixture";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fast-tar-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function unpack(bytes: Uint8Array): string {
  const dest = join(root, "out");
  unpackPackageTarball(bytes, dest);
  return dest;
}

// ---------------------------------------------------------------------------
// Task 3: unpacking a patch tarball
// ---------------------------------------------------------------------------

describe("unpackPackageTarball(): what an npm tarball holds", () => {
  it("writes files under package/ into a fresh 0700 folder", () => {
    const dest = unpack(
      packageTarball({ "package.json": '{"name":"@fast/core"}', "src/index.ts": "export {};\n" }),
    );
    expect(readFileSync(join(dest, "src", "index.ts"), "utf8")).toBe("export {};\n");
    expect(statSync(dest).mode & 0o777).toBe(0o700);
    expect(readdirSync(dest).sort()).toEqual(["package.json", "src"]);
  });

  it("takes a long name from a pax header", () => {
    const long = `package/src/${"a".repeat(120)}.ts`;
    const dest = unpack(
      tarOf([
        { name: "PaxHeader", type: "x", pax: { path: long } },
        { name: "package/src/short.ts", content: "long\n" },
      ]),
    );
    expect(readFileSync(join(dest, "src", `${"a".repeat(120)}.ts`), "utf8")).toBe("long\n");
  });

  it("reads a tarball bun pm pack makes of @fast/core", () => {
    const out = join(root, "packed");
    const packed = Bun.spawnSync(["bun", "pm", "pack", "--destination", out], {
      cwd: join(import.meta.dir, "..", "..", "..", "core"),
    });
    expect(packed.exitCode).toBe(0);
    const file = readdirSync(out).find((name) => name.endsWith(".tgz")) ?? "";
    const files = readPackageTarball(readFileSync(join(out, file)));
    const paths = files.map((entry) => entry.path);
    expect(paths).toContain("package.json");
    expect(paths).toContain("src/index.ts");
  });

  it("reads a pax path by its byte length, multi-byte characters included", () => {
    const name = `package/src/${"é".repeat(60)}.ts`;
    const dest = unpack(
      tarOf([
        { name: "PaxHeader", type: "x", pax: { path: name } },
        { name: "package/src/short.ts", content: "accented\n" },
      ]),
    );
    expect(readFileSync(join(dest, "src", `${"é".repeat(60)}.ts`), "utf8")).toBe("accented\n");
  });

  it("refuses to write into a folder that exists", () => {
    const bytes = packageTarball({ "package.json": "{}" });
    unpack(bytes);
    expect(() => unpack(bytes)).toThrow();
  });
});

describe("unpackPackageTarball(): traversal and links refused", () => {
  const refused: [string, Uint8Array][] = [
    ["a .. segment", tarOf([{ name: "package/../evil.ts", content: "x" }])],
    [
      "a .. via pax",
      tarOf([
        { name: "x", type: "x", pax: { path: "package/../../evil.ts" } },
        { name: "package/ok.ts", content: "x" },
      ]),
    ],
    ["an absolute path", tarOf([{ name: "/etc/evil", content: "x" }])],
    ["a path outside package/", tarOf([{ name: "other/evil.ts", content: "x" }])],
    ["a symlink", tarOf([{ name: "package/link", type: "2", linkname: "/etc/passwd" }])],
    ["a hardlink", tarOf([{ name: "package/link", type: "1", linkname: "package/x" }])],
    ["a device", tarOf([{ name: "package/dev", type: "3" }])],
    ["a backslash", tarOf([{ name: "package\\..\\evil.ts", content: "x" }])],
    [
      "a NUL in a pax path",
      tarOf([
        { name: "x", type: "x", pax: { path: "package/a\0b" } },
        { name: "package/ok.ts", content: "x" },
      ]),
    ],
  ];
  for (const [what, bytes] of refused) {
    it(`refuses ${what}, and leaves nothing behind`, () => {
      expect(() => unpack(bytes)).toThrow();
      expect(existsSync(join(root, "out"))).toBe(false);
      expect(existsSync(join(root, "evil.ts"))).toBe(false);
    });
  }

  it("refuses an archive that inflates past 64 MiB, without inflating it all", () => {
    const bomb = Bun.gzipSync(new Uint8Array(80 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => readPackageTarball(bomb)).toThrow("64 MiB");
  });

  it("refuses an archive that is not gzip or not tar", () => {
    expect(() => unpack(new TextEncoder().encode("not a tarball"))).toThrow();
    expect(() => unpack(Bun.gzipSync(new Uint8Array(100).fill(7)))).toThrow();
  });
});
