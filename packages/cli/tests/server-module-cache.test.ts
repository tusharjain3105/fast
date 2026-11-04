// The dev server imports a page with a fresh `?v=` per change, but the page's
// own imports resolve without the query, so Bun answered them from its module
// cache for the life of the process. Editing a component a page imported left
// the server rendering the old one until a restart.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { evictServerModules } from "../src/server-module-cache";

// ---------------------------------------------------------------------------
// evictServerModules
// ---------------------------------------------------------------------------

describe("evictServerModules()", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-evict-"));
    mkdirSync(join(root, "routes/_ui"), { recursive: true });
    mkdirSync(join(root, "components"), { recursive: true });
    writeFileSync(join(root, "components/badge.ts"), `export const label = "v1";`);
    writeFileSync(
      join(root, "routes/_ui/card.ts"),
      `import { label } from "../../components/badge";\nexport const card = "card:" + label;`,
    );
    writeFileSync(
      join(root, "routes/index.ts"),
      `import { card } from "./_ui/card";\nexport const page = "page:" + card;`,
    );
    writeFileSync(join(root, "routes/other.ts"), `export const other = Math.random();`);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("serves the edited dependency to the next import of the page", async () => {
    const first = await import(`${join(root, "routes/index.ts")}?v=1`);
    expect(first.page).toBe("page:card:v1");

    writeFileSync(join(root, "components/badge.ts"), `export const label = "v2";`);
    evictServerModules(join(root, "components/badge.ts"), root);

    const second = await import(`${join(root, "routes/index.ts")}?v=2`);
    expect(second.page).toBe("page:card:v2");
  });

  it("evicts the edited module and its importers, and nothing else", async () => {
    await import(`${join(root, "routes/index.ts")}?v=1`);
    const other = await import(join(root, "routes/other.ts"));

    const evicted = evictServerModules(join(root, "components/badge.ts"), root);

    // Keys may name the temp dir as /var/... or /private/var/..., so compare from the project down.
    const name = root.split("/").pop() as string;
    const relative = (key: string): string => key.slice(key.indexOf(name) + name.length + 1);
    expect(evicted.map(relative).sort()).toEqual([
      "components/badge.ts",
      "routes/_ui/card.ts",
      "routes/index.ts?v=1",
    ]);
    // Module state outside the edit, a database handle say, survives the change.
    expect((await import(join(root, "routes/other.ts"))).other).toBe(other.other);
  });

  it("returns nothing for a file the server never loaded", () => {
    expect(evictServerModules(join(root, "e2e/home.spec.ts"), root)).toEqual([]);
  });
});
