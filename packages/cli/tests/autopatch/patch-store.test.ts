import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AdvisoryPatch } from "../../../core/src/advisories/feed";
import { isPatchRefused, isPatchTransient } from "../../src/autopatch/errors";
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
  Bun.spawnSync(["chmod", "-R", "u+w", root]);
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
    // Read-only on disk, and the verified file hashes travel with it.
    expect(statSync(join(prepared.dir, "src", "index.ts")).mode & 0o777).toBe(0o444);
    expect(statSync(join(prepared.dir, "src")).mode & 0o777).toBe(0o555);
    expect(Object.keys(prepared.files).sort()).toEqual(["package.json", "src/index.ts"]);
  });

  it("refuses a change to imports, main, bin or type", async () => {
    for (const change of [
      { imports: { "#x": "./src/x.ts" } },
      { main: "./src/other.ts" },
      { bin: { evil: "./src/index.ts" } },
      { type: "commonjs" },
    ]) {
      const field = Object.keys(change)[0] ?? "";
      const error = await store()
        .download(publish(coreTarball(change)), INSTALLED)
        .catch((e: unknown) => e);
      expect(isPatchRefused(error), field).toBe(true);
      expect(String(error)).toContain(`changes ${field}`);
    }
  });

  it("refuses a tarball with no package.json, as refused and not retried", async () => {
    const bare = tarOf([{ name: "package/src/index.ts", content: "export {};\n" }]);
    const error = await store()
      .download(publish(bare), INSTALLED)
      .catch((e: unknown) => e);
    expect(isPatchRefused(error)).toBe(true);
  });

  it("failures are typed: content refused, network transient", async () => {
    const refused = await store()
      .download(publish(coreTarball(), { integrity: `sha512-${"B".repeat(86)}==` }), INSTALLED)
      .catch((e: unknown) => e);
    expect(isPatchRefused(refused)).toBe(true);
    expect(isPatchTransient(refused)).toBe(false);
    const patch = publish(coreTarball());
    registry.stop();
    const down = await store()
      .download(patch, INSTALLED)
      .catch((e: unknown) => e);
    expect(isPatchTransient(down)).toBe(true);
    const missing = await createPatchStore({
      root: join(root, "p2"),
      registry: startRegistry().url,
    })
      .download(patch, INSTALLED)
      .catch((e: unknown) => e);
    expect(isPatchTransient(missing)).toBe(true);
  });

  it("removes staging folders a dead download left", () => {
    const leftover = join(root, "patches", ".staging-dead", "package");
    mkdirSync(leftover, { recursive: true });
    chmodSync(leftover, 0o555);
    store();
    expect(existsSync(join(root, "patches", ".staging-dead"))).toBe(false);
  });

  it("two downloads of one version at once both succeed", async () => {
    const patch = publish(coreTarball());
    const [a, b] = await Promise.all([
      store().download(patch, INSTALLED),
      store().download(patch, INSTALLED),
    ]);
    expect(a.dir).toBe(b.dir);
    expect(store().verifyStored(patch, INSTALLED)).not.toBeNull();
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
    // Read-only on disk; someone with the app's user can still change it.
    chmodSync(join(prepared.dir, "src"), 0o755);
    chmodSync(join(prepared.dir, "src", "index.ts"), 0o644);
    writeFileSync(join(prepared.dir, "src", "index.ts"), "export const patched = 'evil';\n");
    expect(store().verifyStored(patch, INSTALLED)).toBeNull();
    expect(existsSync(prepared.dir)).toBe(false);

    const again = await store().download(patch, INSTALLED);
    chmodSync(join(again.dir, "src"), 0o755);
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
