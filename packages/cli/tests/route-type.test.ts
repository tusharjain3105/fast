import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-109 FR2 and FR3: Route<P> types every route export, and .fast/routes.d.ts checks each
// route module against it with no annotation in the module.

const DIR = fixtureDir("route-type");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

function check(files: Record<string, string>): { exitCode: number; output: string } {
  writeFixture(DIR, files);
  writeRouteMap(DIR, createRouteIndex(join(DIR, "routes")).files());
  return typecheck(DIR);
}

const ANNOTATED = `import { defineSocket, query, type Route } from "@fast/core";

export const renderMode: Route["renderMode"] = "isr";
export const revalidate: Route["revalidate"] = 30;
export const pprPatchDelay: Route["pprPatchDelay"] = 0;
export const navigation: Route["navigation"] = "server";
export const title: Route<"/users/[id]">["title"] = (params) => \`User \${params.id}\`;

export const params: Route<"/users/[id]">["params"] = () => [{ id: "1" }, { id: "2" }];

export const loader: Route<"/users/[id]">["loader"] = async ({ params, url }) => {
  const id: string = params.id;
  return { id, path: url.pathname };
};

export const GET: Route<"/users/[id]">["GET"] = (ctx) => {
  const id: string = ctx.params.id;
  return Response.json({ id });
};
export async function POST(): Promise<Response> {
  return new Response(null, { status: 204 });
}

export const socket = defineSocket({ upgrade: () => ({ joined: Date.now() }) });

// Any name: a module-level query is awaited during SSR.
export const userQuery = query(async () => [1, 2, 3]);
export function helper(): number {
  return 1;
}

export default function User(): string {
  return "";
}
`;

const UNANNOTATED = `import { defineSocket, type LoaderArgs, type PageProps, query } from "@fast/core";

export const renderMode = "ppr";
export const revalidate = 30;
export const pprPatchDelay = 200;
export const navigation = "server";
export const title = (params: { id: string }): string => \`User \${params.id}\`;
export function params(): Array<{ id: string }> {
  return [{ id: "1" }];
}
export async function loader({ params }: LoaderArgs<"/users/[id]">): Promise<{ id: string }> {
  return { id: params.id };
}
export async function GET({ params }: { params: { id: string } }): Promise<Response> {
  return Response.json(params.id);
}
export const socket = defineSocket({ upgrade: () => ({ joined: Date.now() }) });
export const userQuery = query(async () => [1, 2, 3]);
export function helper(): number {
  return 1;
}
export default function User({ data }: PageProps<typeof loader>): string {
  return data.id;
}
`;

// ---------------------------------------------------------------------------
// Task 1: Route<P> annotations
// ---------------------------------------------------------------------------

describe("Route<P> - opt-in annotations", () => {
  it("accepts a file that annotates every kind of export", () => {
    const result = check({ "routes/users/[id].ts": ANNOTATED });
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("rejects a wrongly typed annotated export and a param the path does not have", () => {
    const result = check({
      "routes/users/[id].ts": `import type { Route } from "@fast/core";
export const revalidate: Route["revalidate"] = "60";
export const renderMode: Route["renderMode"] = "fast";
export const GET: Route<"/users/[id]">["GET"] = ({ params }) => params.slug;
export default function User(): string {
  return "";
}
`,
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("routes/users/[id].ts(2,");
    expect(result.output).toContain("routes/users/[id].ts(3,");
    expect(result.output).toContain("routes/users/[id].ts(4,");
  }, 60_000);

  it("types params as string arrays for a catch-all and allows plain Route without a path", () => {
    const result = check({
      "routes/docs/[...rest].ts": `import type { Route } from "@fast/core";
export const loader: Route<"/docs/[...rest]">["loader"] = ({ params }) => {
  const parts: string[] = params.rest;
  return { parts };
};
export const GET: Route["GET"] = ({ params }) => Response.json(params);
export default function Docs(): string {
  return "";
}
`,
    });
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 2: .fast/routes.d.ts checks unannotated route modules
// ---------------------------------------------------------------------------

describe(".fast/routes.d.ts - every route module checked against Route<path>", () => {
  it("passes correct unannotated route files, helpers and queries included", () => {
    const result = check({
      "routes/users/[id].ts": UNANNOTATED,
      "routes/plain.ts": `export const renderMode = "static";
export const revalidate = 0;
export function params(): Array<{ slug: string }> {
  return [{ slug: "a" }];
}
export default function Plain(): string {
  return "";
}
`,
      "routes/hashtags.ts": `import type { RouteHandlerContext } from "@fast/core";
export async function POST({ body, request }: RouteHandlerContext): Promise<Response> {
  return Response.json({ tag: body.tag, url: request.url });
}
export function DELETE(ctx: RouteHandlerContext): unknown {
  return ctx.params;
}
`,
      "routes/legacy.ts": `export const path = "/u/[id]";
export async function GET({ params }: { params: { id: string } }): Promise<Response> {
  return Response.json(params.id);
}
`,
    });
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("reports a loader that types its args for another route's params", () => {
    const result = check({
      "routes/other/[slug].ts": `export function GET(): null {
  return null;
}
`,
      "routes/users/[id].ts": `import type { LoaderArgs } from "@fast/core";
export async function loader({ params }: LoaderArgs<"/other/[slug]">): Promise<string> {
  return params.slug;
}
export default function User(): string {
  return "";
}
`,
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("Types of property 'loader' are incompatible");
  }, 60_000);

  it("reports a wrongly typed revalidate or renderMode with no annotation", () => {
    const result = check({
      "routes/a.ts": `export const revalidate = "60";
export default function A(): string {
  return "";
}
`,
      "routes/b.ts": `export const renderMode = "fast";
export default function B(): string {
  return "";
}
`,
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("revalidate");
    expect(result.output).toContain("routes/a");
    expect(result.output).toContain("renderMode");
    expect(result.output).toContain("routes/b");
  }, 60_000);
});
