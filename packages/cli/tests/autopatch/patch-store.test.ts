import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AdvisoryPatch } from "../../../core/src/advisories/feed";
import { createPatchStore, type InstalledPackage, sri512 } from "../../src/autopatch/patch-store";
import { type Registry, startRegistry } from "./registry-fixture";
import { packageTarball, tarOf } from "./tar-fixture";

const INSTALLED: InstalledPackage = {
  name: "@fast/core",
  manifest: {
    name: "@fast/core",
    version: "0.2.3",
    exports: { ".": "./src/index.ts" },
    dependencies: { kleur: "^4.1.5" },
  },
};

function coreTarball(
  overrides: Record<string, unknown> = {},
  files: Record<string, string> = {},
): Uint8Array {
  const manifest = { ...INSTALLED.manifest, version: "0.2.4", ...overrides };
  return packageTarball({
    "package.json": JSON.stringify(manifest),
    "src/index.ts": "export const patched = true;\n",
    ...files,
  });
}

let root: string;
let registry: Registry;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fast-patches-"));
  registry = startRegistry();
});

afterEach(() => {
  registry.stop();
  rmSync(root, { recursive: true, force: true });
});

function publish(
  tarball: Uint8Array,
  extra: { integrity?: string; tarballUrl?: string } = {},
): AdvisoryPatch {
  registry.publish("@fast/core", "0.2.4", { tarball, ...extra });
  return { name: "@fast/core", version: "0.2.4", sha512: sri512(tarball) };
}

function store(): ReturnType<typeof createPatchStore> {
  return createPatchStore({ root: join(root, "patches"), registry: registry.url });
}

// ---------------------------------------------------------------------------
// Task 3: download, check and store a patch release
// ---------------------------------------------------------------------------

describe("patch store: download", () => {
  it("stores the unpacked package under <version>/, beside its tarball", async () => {
    const patch = publish(coreTarball());
    const prepared = await store().download(patch, INSTALLED);
    expect(prepared.dir).toBe(join(root, "patches", "0.2.4", "core"));
    expect(readFileSync(join(prepared.dir, "src", "index.ts"), "utf8")).toContain("patched");
    expect(existsSync(join(root, "patches", "0.2.4", "core.tgz"))).toBe(true);
    expect(statSync(join(root, "patches")).mode & 0o777).toBe(0o700);
    expect(registry.requests).toEqual(["/@fast/core", "/tarballs/core-0.2.4.tgz"]);
  });

  it("tampered tarball refused: the feed's sha512 is the trust anchor", async () => {
    const patch = publish(coreTarball());
    registry.publish("@fast/core", "0.2.4", { tarball: coreTarball({}, { "src/evil.ts": "x" }) });
    await expect(store().download(patch, INSTALLED)).rejects.toThrow("not the feed's");
    expect(existsSync(join(root, "patches", "0.2.4"))).toBe(false);
  });

  it("refused when npm's integrity disagrees", async () => {
    const tarball = coreTarball();
    const patch = publish(tarball, { integrity: `sha512-${"B".repeat(86)}==` });
    await expect(store().download(patch, INSTALLED)).rejects.toThrow("npm's integrity");
  });

  it("refused when the tarball is not the package or version the feed names", async () => {
    await expect(
      store().download(publish(coreTarball({ version: "0.2.5" })), INSTALLED),
    ).rejects.toThrow("not @fast/core@0.2.4");
    await expect(
      store().download(publish(coreTarball({ name: "@fast/cli" })), INSTALLED),
    ).rejects.toThrow("not @fast/core@0.2.4");
    expect(existsSync(join(root, "patches", "0.2.4", "core"))).toBe(false);
  });

  it("dependency change refused", async () => {
    const added = coreTarball({ dependencies: { kleur: "^4.1.5", "left-pad": "1.0.0" } });
    await expect(store().download(publish(added), INSTALLED)).rejects.toThrow(
      "changes dependencies",
    );
    const peer = coreTarball({ peerDependencies: { react: "*" } });
    await expect(store().download(publish(peer), INSTALLED)).rejects.toThrow(
      "changes peerDependencies",
    );
    const exportsChanged = coreTarball({ exports: { ".": "./src/index.ts", "./x": "./src/x.ts" } });
    await expect(store().download(publish(exportsChanged), INSTALLED)).rejects.toThrow(
      "changes exports",
    );
  });

  it("traversal tarball refused, even when the feed signed it", async () => {
    const evil = tarOf([
      {
        name: "package/package.json",
        content: JSON.stringify({ ...INSTALLED.manifest, version: "0.2.4" }),
      },
      { name: "package/../../escaped.ts", content: "x" },
    ]);
    await expect(store().download(publish(evil), INSTALLED)).rejects.toThrow("refused");
    expect(existsSync(join(root, "escaped.ts"))).toBe(false);
    expect(existsSync(join(root, "patches", "0.2.4"))).toBe(false);
  });

  it("refuses a tarball URL on another origin", async () => {
    const patch = publish(coreTarball(), { tarballUrl: "http://127.0.0.2:1/core.tgz" });
    await expect(store().download(patch, INSTALLED)).rejects.toThrow("not the registry's");
  });

  it("refuses a plain-http registry that is not on this machine", async () => {
    const remote = createPatchStore({ root, registry: "http://registry.example.com" });
    await expect(remote.download(publish(coreTarball()), INSTALLED)).rejects.toThrow("https");
  });
});

describe("patch store: a stored patch is checked again", () => {
  it("a stored patch verifies without downloading again", async () => {
    const patch = publish(coreTarball());
    await store().download(patch, INSTALLED);
    const before = registry.requests.length;
    expect(store().verifyStored(patch, INSTALLED)?.version).toBe("0.2.4");
    await store().download(patch, INSTALLED);
    expect(registry.requests.length).toBe(before);
  });

  it("tampered cache refused: a changed or added file in the tree", async () => {
    const patch = publish(coreTarball());
    const prepared = await store().download(patch, INSTALLED);
    writeFileSync(join(prepared.dir, "src", "index.ts"), "export const patched = 'evil';\n");
    expect(store().verifyStored(patch, INSTALLED)).toBeNull();
    expect(existsSync(prepared.dir)).toBe(false);

    const again = await store().download(patch, INSTALLED);
    writeFileSync(join(again.dir, "src", "extra.ts"), "export {};\n");
    expect(store().verifyStored(patch, INSTALLED)).toBeNull();
  });

  it("tampered cache refused: a stored tarball that is not the feed's", async () => {
    const patch = publish(coreTarball());
    await store().download(patch, INSTALLED);
    const forged = coreTarball({}, { "src/evil.ts": "x" });
    writeFileSync(join(root, "patches", "0.2.4", "core.tgz"), forged);
    expect(store().verifyStored(patch, INSTALLED)).toBeNull();
  });
});
