import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { routeTypesDir, writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-88 FR2: a route imports its own types from ./$types, with no path written.

const DIR = fixtureDir("route-dollar-types");
const STALE = fixtureDir("route-dollar-types-stale");

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  rmSync(STALE, { recursive: true, force: true });
});

function check(dir: string, files: Record<string, string>): { exitCode: number; output: string } {
  writeFixture(dir, files);
  writeRouteMap(dir, createRouteIndex(join(dir, "routes")).files());
  return typecheck(dir);
}

describe("./$types: route types without the path", () => {
  it("types params from the file path for handlers, the loader and the page", () => {
    const result = check(DIR, {
      "routes/users/[id].tsx": `import type { Ctx, LoaderArgs, PageProps, Params } from "./$types";
export async function GET({ params }: Ctx): Promise<string> {
  const id: string = params.id;
  // @ts-expect-error the route has no slug param
  return params.slug + id;
}
export async function loader({ params }: LoaderArgs): Promise<{ id: string }> {
  return { id: params.id };
}
export default function User({ data, params }: PageProps<typeof loader>): string {
  const same: Params = params;
  return data.id + same.id;
}
`,
      "routes/docs/[...rest].ts": `import type { Ctx } from "./$types";
export function GET({ params }: Ctx): string[] {
  const rest: string[] = params.rest;
  return rest;
}
`,
      "routes/moved/legacy.ts": `import type { Ctx } from "./$types";
export const path = "/u/[handle]";
export function GET({ params }: Ctx): string {
  return params.handle;
}
`,
      "routes/(app)/team/[member].ts": `import type { Ctx, Route } from "./$types";
export const title: Route["title"] = (params) => params.member;
export function GET({ params }: Ctx): string {
  return params.member;
}
`,
      "routes/trains/[number]/index.tsx": `import type { Ctx } from "./$types";
export function GET({ params }: Ctx): string {
  return params.number;
}
export default function Train(): string {
  return "";
}
`,
      "routes/trains/[number]/live.tsx": `import type { Ctx } from "./$types";
export function GET({ params }: Ctx): string {
  return params.number;
}
`,
      "routes/posts/index.tsx": `import type { Ctx } from "./index.$types";
export function GET({ params }: Ctx): number {
  // @ts-expect-error the index has no slug param
  return params.slug.length;
}
`,
      "routes/posts/[slug].tsx": `import type { Ctx } from "./[slug].$types";
export function GET({ params }: Ctx): string {
  return params.slug;
}
`,
      "routes/posts/ambiguous.ts": `import type { Ctx } from "./$types";
// @ts-expect-error posts/ holds routes with different params, so ./$types names the per-file modules
function read({ params }: Ctx): unknown {
  return params;
}
export function GET(): unknown {
  return read;
}
`,
    });
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("removes the types of a route that is gone", () => {
    writeFixture(STALE, {
      "routes/a/[id].ts": "export function GET(): number {\n  return 1;\n}\n",
      "routes/b.ts": "export function GET(): number {\n  return 1;\n}\n",
    });
    writeRouteMap(STALE, createRouteIndex(join(STALE, "routes")).files());
    const types = routeTypesDir(STALE);
    expect(existsSync(join(types, "routes", "a", "$types.d.ts"))).toBe(true);
    expect(existsSync(join(types, "routes", "a", "[id].$types.d.ts"))).toBe(true);
    rmSync(join(STALE, "routes", "a"), { recursive: true });
    writeRouteMap(STALE, createRouteIndex(join(STALE, "routes")).files());
    expect(existsSync(join(types, "routes", "a"))).toBe(false);
    expect(existsSync(join(types, "routes", "b.$types.d.ts"))).toBe(true);
  });
});
