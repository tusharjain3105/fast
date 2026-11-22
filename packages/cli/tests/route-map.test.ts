import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { renderRouteMap, writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-74 FR6: Ctx<P> and LoaderArgs<P> accept only mapped paths and type params from them.

const TYPES = fixtureDir("route-map-types");
const OPEN = fixtureDir("route-map-open");
const GROUPS = fixtureDir("route-map-groups");

afterAll(() => {
  rmSync(TYPES, { recursive: true, force: true });
  rmSync(OPEN, { recursive: true, force: true });
  rmSync(GROUPS, { recursive: true, force: true });
});

describe("renderRouteMap() - generated declarations", () => {
  it("lists every route id, sorted, and imports socket types relative to the output", () => {
    const out = renderRouteMap(
      [
        {
          filePath: "/app/routes/users/[id].tsx",
          routePath: "/users/:id",
          id: "/users/[id]",
          key: ["users", "id"],
          exports: {
            names: ["default"],
            literals: {},
            hasStarExport: false,
            calls: {},
            importsFlow: false,
            flowImports: [],
          },
        },
        {
          filePath: "/app/routes/chat.tsx",
          routePath: "/chat",
          id: "/chat",
          key: ["chat"],
          exports: {
            names: ["socket"],
            literals: {},
            hasStarExport: false,
            calls: {},
            importsFlow: false,
            flowImports: [],
          },
        },
      ],
      "/app/.fast/routes.d.ts",
    );
    expect(out).toContain('declare module "@fast/core"');
    expect(out).toContain('"/chat": { socket: typeof import("../routes/chat").socket };');
    expect(out).toContain('"/users/[id]": { socket: never };');
    expect(out.indexOf('"/chat"')).toBeLessThan(out.indexOf('"/users/[id]"'));
  });
});

describe("route map types - Ctx and LoaderArgs", () => {
  it("accepts mapped paths, types params from them, and rejects unknown paths", () => {
    writeFixture(TYPES, {
      "routes/users/[id].ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/users/[id]">): string {
  const id: string = params.id;
  return id;
}
export function POST({ params }: Ctx<"/users/[id]">): number {
  // @ts-expect-error params.id is a string
  return params.id;
}
`,
      "routes/files/[...rest].ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/files/[...rest]">): string[] {
  const rest: string[] = params.rest;
  return rest;
}
`,
      "routes/legacy.ts": `import type { LoaderArgs } from "@fast/core";
export const path = "/u/[handle]";
export async function loader({ params }: LoaderArgs<"/u/[handle]">): Promise<string> {
  return params.handle;
}
export default function Legacy(): null {
  return null;
}
`,
      "routes/plain.ts": `import type { Ctx } from "@fast/core";
export async function GET(): Promise<{ ok: boolean }> {
  return { ok: true };
}
export function POST(ctx: Ctx): unknown {
  return ctx.params;
}
`,
      "routes/wrong.ts": `import type { Ctx } from "@fast/core";
// @ts-expect-error "/nope" is not a route in the map
export function GET(ctx: Ctx<"/nope">): unknown {
  return ctx;
}
`,
    });
    writeRouteMap(TYPES, createRouteIndex(join(TYPES, "routes")).files());
    const result = typecheck(TYPES);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("accepts any path while no route map has been generated", () => {
    writeFixture(OPEN, {
      "routes/any.ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/whatever/[id]">): string {
  return params.id;
}
`,
    });
    const result = typecheck(OPEN);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});

// PRD-115: a (name) folder adds no URL segment, so its routes are keyed by the real URL.
describe("route map types - route groups", () => {
  it("keys a group's route by its URL, without the group", () => {
    writeFixture(GROUPS, {
      "routes/(auth)/reset/[token].ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/reset/[token]">): string {
  return params.token;
}
`,
      "routes/(auth)/wrong.ts": `import type { Ctx } from "@fast/core";
// @ts-expect-error the group is not part of the URL
export function GET(ctx: Ctx<"/(auth)/wrong">): unknown {
  return ctx;
}
`,
    });
    writeRouteMap(GROUPS, createRouteIndex(join(GROUPS, "routes")).files());
    const result = typecheck(GROUPS);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
