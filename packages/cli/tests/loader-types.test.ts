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
      "routes/items/[id].ts": `import type { LoaderArgs, PageProps } from "@fast/core";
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
      "routes/ctx-url.ts": `import { type Ctx, defineSocket, type LoaderArgs } from "@fast/core";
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
      "routes/static.ts": `import type { PageProps } from "@fast/core";
export default function Static({ data }: PageProps): string {
  const nothing: undefined = data;
  return String(nothing);
}
`,
    });
    writeRouteMap(DIR, createRouteIndex(join(DIR, "routes")).files());
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});

describe("PageProps<typeof loader> - data is what JSON delivers", () => {
  it("types a Date as a string, drops functions and undefined, and maps nested values", () => {
    writeFixture(DIR, {
      "routes/wire.ts": `import type { PageProps } from "@fast/core";
export async function loader(): Promise<{
  when: Date;
  nested: { at: Date; list: Array<Date | undefined> };
  fn: () => void;
  gone: undefined;
  maybe?: number;
}> {
  return { when: new Date(), nested: { at: new Date(), list: [] }, fn: () => {}, gone: undefined };
}
export default function Wire({ data }: PageProps<typeof loader>): string {
  const when: string = data.when;
  // @ts-expect-error a Date arrives as a string
  data.when.getTime();
  const at: string = data.nested.at;
  const first: string | null = data.nested.list[0];
  // @ts-expect-error functions do not survive JSON
  data.fn();
  // @ts-expect-error an undefined property is dropped
  const gone: undefined = data.gone;
  const maybe: number | undefined = data.maybe;
  return when + at + String(first) + String(gone) + String(maybe);
}
`,
      "routes/nothing.ts": `import type { PageProps } from "@fast/core";
export async function loader(): Promise<{ n: number } | undefined> {
  return undefined;
}
export default function Nothing({ data }: PageProps<typeof loader>): string {
  const value: { n: number } | null = data;
  // @ts-expect-error a top-level undefined arrives as null
  const missing: undefined = data;
  return String(value) + String(missing);
}
`,
    });
    writeRouteMap(DIR, createRouteIndex(join(DIR, "routes")).files());
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
