import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { _routes, matchRoute, registerRoutes } from "../../src/router/routes";
import { flowStepCollisions, scanRoutes } from "../../src/router/scanner";

// PRD-150 task 4 review: only a page whose flow has urls: true takes `<page>/<step>`,
// and only for that flow's states. Every other path under a flow page is the plain 404.

const DIR = join(tmpdir(), `fast-flow-steps-${process.pid}`);
const ROUTES = join(DIR, "routes");

function write(rel: string, body: string): void {
  const full = join(DIR, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  write(
    "flows/login.flow.ts",
    `export const login = flow("login", { urls: true, initial: "identify", states: { identify: {}, otp: {} } });\n`,
  );
  write(
    "flows/wizard.flow.ts",
    `export const wizard = flow("wizard", { initial: "a", states: { a: {}, b: {} } });\n`,
  );
  write(
    "routes/login.tsx",
    `import { login } from "../flows/login.flow";\nexport default function P() { return null; }\n`,
  );
  write(
    "routes/wizard.tsx",
    `import { wizard } from "../flows/wizard.flow";\nexport default function P() { return null; }\n`,
  );
});

afterAll(() => rmSync(DIR, { recursive: true, force: true }));
afterEach(() => {
  _routes.length = 0;
});

describe("scanRoutes(): flow step paths", () => {
  it("a page importing a urls flow lists its steps; one without urls lists none", async () => {
    const entries = await scanRoutes(ROUTES);
    const byPath = Object.fromEntries(entries.map((entry) => [entry.path, entry]));
    expect(byPath["/login"]?.flowSteps).toEqual(["identify", "otp", "cancelled"]);
    expect(byPath["/wizard"]?.flowSteps).toBeUndefined();
  });

  it("a real route at <page>/<step> is a collision, named", async () => {
    // PRD-161: login/otp.tsx beside login.tsx is a routes key collision, so reach the step by path.
    write(
      "routes/otp.tsx",
      `export const path = "/login/otp";\nexport default function P() { return null; }\n`,
    );
    try {
      const collisions = flowStepCollisions(await scanRoutes(ROUTES));
      expect(collisions).toHaveLength(1);
      expect(collisions[0]).toContain("/login/otp");
    } finally {
      rmSync(join(ROUTES, "otp.tsx"), { force: true });
    }
    expect(flowStepCollisions(await scanRoutes(ROUTES))).toEqual([]);
  });
});

describe("scanRoutes(): flow steps it cannot read", () => {
  it("a spread in states, or a .flow import it cannot resolve, is named on the entry", async () => {
    write(
      "flows/spread.flow.ts",
      `const more = { b: {} };\nexport const s = flow("s", { urls: true, initial: "a", states: { a: {}, ...more } });\n`,
    );
    write(
      "routes/spread.tsx",
      `import { s } from "../flows/spread.flow";\nexport default function P() { return null; }\n`,
    );
    write(
      "routes/aliased.tsx",
      `import { t } from "~/flows/other.flow";\nexport default function P() { return null; }\n`,
    );
    try {
      const entries = await scanRoutes(ROUTES);
      const byPath = Object.fromEntries(entries.map((entry) => [entry.path, entry]));
      expect(byPath["/spread"]?.flowSteps).toBeUndefined();
      expect(byPath["/spread"]?.flowStepProblems?.[0]).toContain("spread.flow.ts");
      expect(byPath["/aliased"]?.flowStepProblems?.[0]).toContain("~/flows/other.flow");
      expect(byPath["/login"]?.flowStepProblems).toBeUndefined();
    } finally {
      rmSync(join(ROUTES, "spread.tsx"));
      rmSync(join(ROUTES, "aliased.tsx"));
    }
  });
});

describe("matchRoute(): <page>/<step>", () => {
  const page = (): null => null;

  it("matches only a page with flowSteps, and only those step names", () => {
    registerRoutes([
      { path: "/login", page, serverNav: true, flowSteps: ["identify", "otp"] },
      { path: "/wizard", page, serverNav: true },
    ]);
    expect(matchRoute("/login/otp")?.step).toEqual({ base: "/login", name: "otp" });
    expect(matchRoute("/login/junk")).toBeNull();
    expect(matchRoute("/wizard/a")).toBeNull();
  });
});
