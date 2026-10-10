import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

const DIR = fixtureDir("loader-types");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe("PageProps<typeof loader> - loader data into the page", () => {
  it("types data from the loader and drops a Response branch", () => {
    writeFixture(DIR, {
      "pages/items/[id].ts": `import type { LoaderArgs, PageProps } from "@fast/core";
export async function loader({ params }: LoaderArgs<"/items/[id]">): Promise<{ name: string; count: number } | Response> {
  if (params.id === "old") return Response.redirect("/items/new", 302);
  return { name: params.id, count: 1 };
}
export default function Item({ data }: PageProps<typeof loader>): string {
  const name: string = data.name;
  // @ts-expect-error count is a number
  const wrong: string = data.count;
  return name + wrong;
}
`,
      "pages/ctx-url.ts": `import { type Ctx, defineSocket, type LoaderArgs } from "@fast/core";
export async function loader({ url }: LoaderArgs): Promise<{ path: string }> {
  return { path: url.pathname };
}
export async function GET({ url }: Ctx): Promise<{ tab: string | null }> {
  return { tab: url.searchParams.get("tab") };
}
export const socket = defineSocket({
  upgrade({ url }) {
    const where: URL = url;
    return { where: where.pathname };
  },
});
export default function CtxUrl(): string {
  return "";
}
`,
      "pages/static.ts": `import type { PageProps } from "@fast/core";
export default function Static({ data }: PageProps): string {
  const nothing: undefined = data;
  return String(nothing);
}
`,
    });
    writeRouteMap(DIR, createRouteIndex(join(DIR, "pages")).files());
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
