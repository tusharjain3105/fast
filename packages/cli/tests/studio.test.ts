import { describe, expect, it } from "bun:test";

import { createStudioHandler, isStudioPath, resolveStudioConfig } from "../src/studio";

// ---------------------------------------------------------------------------
// Task 1: Studio mount + shell
// ---------------------------------------------------------------------------
describe("resolveStudioConfig(): config resolution", () => {
  it("enables Studio by default in dev with the default mount path", () => {
    expect(resolveStudioConfig(undefined, true)).toEqual({
      enabled: true,
      mountPath: "/__studio",
      mini: true,
    });
  });

  it("is disabled outside dev regardless of config", () => {
    expect(resolveStudioConfig(undefined, false).enabled).toBe(false);
    expect(resolveStudioConfig({ path: "/x" }, false).enabled).toBe(false);
  });

  it("honours `studio: false` to disable in dev", () => {
    expect(resolveStudioConfig(false, true).enabled).toBe(false);
  });

  it("honours a custom mount path via `studio: { path }`", () => {
    expect(resolveStudioConfig({ path: "/__panel" }, true)).toEqual({
      enabled: true,
      mountPath: "/__panel",
      mini: true,
    });
  });

  // PRD-85 task 3: the mini studio has its own off switch; Studio's turns it off too.
  it("keeps Studio and drops the mini studio with `studio: { mini: false }`", () => {
    expect(resolveStudioConfig({ mini: false }, true)).toEqual({
      enabled: true,
      mountPath: "/__studio",
      mini: false,
    });
    expect(resolveStudioConfig(false, true).mini).toBe(false);
    expect(resolveStudioConfig(undefined, false).mini).toBe(false);
  });
});

describe("isStudioPath(): prefix matching", () => {
  it("matches the exact mount path and sub-paths", () => {
    expect(isStudioPath("/__studio", "/__studio")).toBe(true);
    expect(isStudioPath("/__studio/api/routes", "/__studio")).toBe(true);
    expect(isStudioPath("/__studio/events", "/__studio")).toBe(true);
  });

  it("does not match unrelated paths or prefix-collisions", () => {
    expect(isStudioPath("/", "/__studio")).toBe(false);
    expect(isStudioPath("/about", "/__studio")).toBe(false);
    // A user route that merely starts with the same letters must not be captured.
    expect(isStudioPath("/__studiofoo", "/__studio")).toBe(false);
  });
});

describe("createStudioHandler(): request routing", () => {
  it("returns undefined for non-studio requests so the app handler continues", () => {
    const handler = createStudioHandler({ enabled: true });
    expect(handler(new Request("http://localhost:3000/"))).toBeUndefined();
    expect(handler(new Request("http://localhost:3000/about"))).toBeUndefined();
  });

  it("serves the Studio shell HTML for GET /__studio in dev", async () => {
    const handler = createStudioHandler({ enabled: true });
    const res = handler(new Request("http://localhost:3000/__studio"));
    expect(res).toBeInstanceOf(Response);
    const r = (await res) as Response;
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    const html = await r.text();
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Fast Studio");
  });

  it("returns 404 for any studio path when disabled (production)", async () => {
    const handler = createStudioHandler({ enabled: false });
    const res = handler(new Request("http://localhost:3000/__studio"));
    const r = (await res) as Response;
    expect(r.status).toBe(404);
  });

  it("serves the shell at a custom mount path", async () => {
    const handler = createStudioHandler({ enabled: true, mountPath: "/__panel" });
    const res = handler(new Request("http://localhost:3000/__panel"));
    const r = (await res) as Response;
    expect(r.status).toBe(200);
    // The default path is no longer a studio path under a custom mount.
    expect(handler(new Request("http://localhost:3000/__studio"))).toBeUndefined();
  });

  it("serves Route Explorer data as JSON from /api/routes", async () => {
    const handler = createStudioHandler({
      enabled: true,
      getRoutes: () => [
        {
          path: "/",
          kind: "page",
          paramNames: [],
          filePath: "/app/routes/page.tsx",
          renderMode: "ssr",
          hasGuard: false,
          serverNav: false,
        },
      ],
    });
    const res = handler(new Request("http://localhost:3000/__studio/api/routes"));
    const r = (await res) as Response;
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("application/json");
    const body = await r.json();
    expect(body).toHaveLength(1);
    expect(body[0].path).toBe("/");
  });
});
