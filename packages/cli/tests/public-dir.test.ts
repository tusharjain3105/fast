import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  copyPublicDir,
  createPublicServer,
  listPublicFiles,
  PUBLIC_CACHE_CONTROL,
  publicConflicts,
  publicEtag,
  publicRouteKey,
  publicSegments,
  readMemoryLimits,
  resolvePublicDir,
} from "../src/public-dir";

// PRD-106: a public/ folder whose files are served at the site root.

let root: string;

function write(rel: string, body: string | Uint8Array): void {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-public-dir-")));
  write("app/public/robots.txt", "User-agent: *\n");
  write("app/public/img/logo.png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  write("app/public/docs/guide.pdf", "%PDF-1.4\n");
  write("app/public/my file.txt", "spaced\n");
  write("app/public/.env", "SECRET=1\n");
  write("app/public/.git/config", "[core]\n");
  write("app/public/.well-known/security.txt", "Contact: x\n");
  write("app/public/.well-known/acme-challenge/token-1", "token-1.thumbprint\n");
  write("app/public/.well-known/.env", "SECRET=2\n");
  write("app/public/.well-known/.hidden/x.txt", "hidden\n");
  write("app/public/docs/.well-known/x.txt", "nested\n");
  write("app/secret.txt", "outside\n");
  write("outside/leak.txt", "leak\n");
  symlinkSync(join(root, "app", "secret.txt"), join(root, "app", "public", "escape.txt"));
  symlinkSync(join(root, "outside"), join(root, "app", "public", "linked-dir"));
  symlinkSync(join(root, "app", "public", "robots.txt"), join(root, "app", "public", "alias.txt"));
  symlinkSync(join(root, "app", "public", ".env"), join(root, "app", "public", "env-alias.txt"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 1: publicDir config, listing, MIME and the build copy
// ---------------------------------------------------------------------------

describe("resolvePublicDir() - which folder is served", () => {
  it("defaults to public/ in the app", () => {
    expect(resolvePublicDir("/app", undefined)).toBe("/app/public");
  });

  it("uses the folder publicDir names", () => {
    expect(resolvePublicDir("/app", "static")).toBe("/app/static");
    expect(resolvePublicDir("/app", "assets/files")).toBe("/app/assets/files");
  });

  it("false turns it off", () => {
    expect(resolvePublicDir("/app", false)).toBeNull();
  });

  it("refuses anything that is not false or a folder inside the app", () => {
    expect(() => resolvePublicDir("/app", true)).toThrow("publicDir");
    expect(() => resolvePublicDir("/app", "")).toThrow("publicDir");
    expect(() => resolvePublicDir("/app", 3)).toThrow("publicDir");
    expect(() => resolvePublicDir("/app", ".")).toThrow("inside the app");
    expect(() => resolvePublicDir("/app", "../shared")).toThrow("inside the app");
    expect(() => resolvePublicDir("/app", "/etc")).toThrow("inside the app");
  });

  it("refuses the routes folder, or one holding it", () => {
    expect(() => resolvePublicDir("/app", "routes", "/app/routes")).toThrow("routes");
    expect(() => resolvePublicDir("/app", "src", "/app/src/routes")).toThrow("routes");
    expect(resolvePublicDir("/app", "public", "/app/routes")).toBe("/app/public");
  });
});

describe("listPublicFiles() - what a folder serves", () => {
  it("lists every servable file at its URL, sorted", () => {
    const urls = listPublicFiles(join(root, "app", "public")).map((file) => file.url);
    expect(urls).toEqual([
      "/.well-known/acme-challenge/token-1",
      "/.well-known/security.txt",
      "/alias.txt",
      "/docs/guide.pdf",
      "/img/logo.png",
      "/my file.txt",
      "/robots.txt",
    ]);
  });

  it("leaves out hidden names but a top-level .well-known, and links leaving the folder", () => {
    const urls = listPublicFiles(join(root, "app", "public")).map((file) => file.url);
    const outsideWellKnown = urls.map((url) => url.replace(/^\/\.well-known\//, "/"));
    expect(outsideWellKnown.some((url) => url.includes("/."))).toBe(false);
    expect(urls).not.toContain("/.well-known/.env");
    expect(urls).not.toContain("/docs/.well-known/x.txt");
    expect(urls).not.toContain("/escape.txt");
    expect(urls).not.toContain("/env-alias.txt");
    expect(urls.some((url) => url.startsWith("/linked-dir"))).toBe(false);
  });

  it("is empty for a missing folder", () => {
    expect(listPublicFiles(join(root, "nope"))).toEqual([]);
  });

  it("carries size and modification time for the ETag", () => {
    const robots = listPublicFiles(join(root, "app", "public")).find(
      (file) => file.url === "/robots.txt",
    );
    const stat = statSync(join(root, "app", "public", "robots.txt"));
    expect(robots?.size).toBe(stat.size);
    expect(robots?.etag).toBe(publicEtag(stat.size, stat.mtimeMs));
  });
});

describe("copyPublicDir() - the build copy", () => {
  it("copies servable files, and nothing hidden or outside", () => {
    const dest = join(root, "copy-out");
    const count = copyPublicDir(join(root, "app", "public"), dest);
    expect(count).toBe(7);
    expect(readFileSync(join(dest, ".well-known", "security.txt"), "utf8")).toBe("Contact: x\n");
    expect(existsSync(join(dest, ".well-known", ".env"))).toBe(false);
    expect(existsSync(join(dest, ".well-known", ".hidden"))).toBe(false);
    expect(readFileSync(join(dest, "robots.txt"), "utf8")).toBe("User-agent: *\n");
    expect(readFileSync(join(dest, "alias.txt"), "utf8")).toBe("User-agent: *\n");
    expect(existsSync(join(dest, "img", "logo.png"))).toBe(true);
    expect(existsSync(join(dest, ".env"))).toBe(false);
    expect(existsSync(join(dest, ".git"))).toBe(false);
    expect(existsSync(join(dest, "escape.txt"))).toBe(false);
    expect(existsSync(join(dest, "linked-dir"))).toBe(false);
  });

  it("keeps modification times, so an unchanged file keeps its ETag across builds", () => {
    const dest = join(root, "copy-mtime");
    copyPublicDir(join(root, "app", "public"), dest);
    const source = listPublicFiles(join(root, "app", "public"));
    const copied = listPublicFiles(dest);
    expect(copied.map((file) => file.etag)).toEqual(source.map((file) => file.etag));
  });

  it("copies nothing from a missing folder", () => {
    expect(copyPublicDir(join(root, "nope"), join(root, "copy-none"))).toBe(0);
    expect(existsSync(join(root, "copy-none"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 2: refused paths and the route conflict
// ---------------------------------------------------------------------------

describe("publicSegments() - which request paths may reach a file", () => {
  it("decodes a plain path", () => {
    expect(publicSegments("/img/logo.png")).toEqual(["img", "logo.png"]);
    expect(publicSegments("/my%20file.txt")).toEqual(["my file.txt"]);
  });

  it("allows .well-known at the top, raw or encoded", () => {
    expect(publicSegments("/.well-known/security.txt")).toEqual([".well-known", "security.txt"]);
    expect(publicSegments("/%2ewell-known/acme-challenge/t")).toEqual([
      ".well-known",
      "acme-challenge",
      "t",
    ]);
  });

  it("refuses dotfiles and dot segments, raw or encoded", () => {
    for (const path of [
      "/.env",
      "/.git/config",
      "/a/../secret.txt",
      "/%2e%2e/secret.txt",
      "/%2E%2Eenv",
      "/./robots.txt",
      "/%2eenv",
      "/.well-known/.env",
      "/.well-known/.hidden/x.txt",
      "/.well-known/../.env",
      "/docs/.well-known/x.txt",
      "/.Well-Known/security.txt",
    ]) {
      expect(publicSegments(path), path).toBeNull();
    }
  });

  it("refuses encoded slashes and backslashes, empty segments and bad escapes", () => {
    for (const path of [
      "/img%2flogo.png",
      "/img%2Flogo.png",
      "/img%5clogo.png",
      "/img\\logo.png",
      "//robots.txt",
      "/img/",
      "/",
      "/%E0%A4%A",
      "/a%00b",
    ]) {
      expect(publicSegments(path), path).toBeNull();
    }
  });
});

describe("publicConflicts() - a route and a file at one URL", () => {
  it("names both paths for each clash", () => {
    const files = listPublicFiles(join(root, "app", "public"));
    const messages = publicConflicts(files, "public", [
      { path: "/robots.txt", file: "routes/robots.txt.ts" },
      { path: "/docs/guide.pdf", file: "routes/docs/guide.pdf.ts" },
      { path: "/about", file: "routes/about.tsx" },
    ]);
    expect(messages).toEqual([
      "public/docs/guide.pdf and routes/docs/guide.pdf.ts both answer /docs/guide.pdf",
      "public/robots.txt and routes/robots.txt.ts both answer /robots.txt",
    ]);
  });

  it("does not count a pattern route as a clash", () => {
    const files = listPublicFiles(join(root, "app", "public"));
    expect(
      publicConflicts(files, "public", [{ path: "/:slug", file: "routes/[slug].tsx" }]),
    ).toEqual([]);
  });
});

describe("publicRouteKey() - the Bun.serve routes key for a URL", () => {
  it("is the path a browser sends", () => {
    expect(publicRouteKey("/img/logo.png")).toBe("/img/logo.png");
    expect(publicRouteKey("/my file.txt")).toBe("/my%20file.txt");
    expect(publicRouteKey("/café.txt")).toBe("/caf%C3%A9.txt");
    expect(publicRouteKey("/a+b@c.txt")).toBe("/a+b@c.txt");
  });

  it("is null where Bun's router would read the name as syntax", () => {
    expect(publicRouteKey("/a:b.txt")).toBeNull();
    expect(publicRouteKey("/a*b.txt")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 2: serving, ETag and 304
// ---------------------------------------------------------------------------

describe("createPublicServer() - answering a request", () => {
  function request(path: string, init: RequestInit = {}): Request {
    return new Request(`http://localhost${path}`, init);
  }

  describe("dev", () => {
    function server(): ReturnType<typeof createPublicServer> {
      return createPublicServer(join(root, "app", "public"), { live: true });
    }

    it("matches names in their exact case, as fast start does", () => {
      for (const path of ["/ROBOTS.TXT", "/Robots.txt", "/IMG/logo.png", "/img/Logo.png"]) {
        expect(server().answer(request(path), path), path).toBeNull();
      }
    });

    it("serves a file with its MIME type, Cache-Control and ETag", async () => {
      const response = server().answer(request("/img/logo.png"), "/img/logo.png");
      expect(response?.status).toBe(200);
      expect(response?.headers.get("content-type")).toBe("image/png");
      expect(response?.headers.get("cache-control")).toBe(PUBLIC_CACHE_CONTROL);
      expect(response?.headers.get("etag")).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
      expect(new Uint8Array((await response?.arrayBuffer()) ?? new ArrayBuffer(0))[1]).toBe(80);
    });

    it("answers 304 to a matching If-None-Match", () => {
      const first = server().answer(request("/robots.txt"), "/robots.txt");
      const etag = first?.headers.get("etag") ?? "";
      for (const header of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
        const again = server().answer(
          request("/robots.txt", { headers: { "If-None-Match": header } }),
          "/robots.txt",
        );
        expect(again?.status, header).toBe(304);
        expect(again?.headers.get("etag")).toBe(etag);
      }
      const stale = server().answer(
        request("/robots.txt", { headers: { "If-None-Match": '"stale"' } }),
        "/robots.txt",
      );
      expect(stale?.status).toBe(200);
    });

    it("answers HEAD and leaves other methods alone", () => {
      expect(
        server().answer(request("/robots.txt", { method: "HEAD" }), "/robots.txt")?.status,
      ).toBe(200);
      expect(server().answer(request("/robots.txt", { method: "POST" }), "/robots.txt")).toBeNull();
    });

    it("serves .well-known at the top", async () => {
      const path = "/.well-known/security.txt";
      const response = server().answer(request(path), path);
      expect(response?.status).toBe(200);
      expect(await response?.text()).toBe("Contact: x\n");
    });

    it("returns null for a path it does not serve", () => {
      for (const path of [
        "/.env",
        "/.well-known/.env",
        "/.well-known/.hidden/x.txt",
        "/docs/.well-known/x.txt",
        "/env-alias.txt",
        "/escape.txt",
        "/linked-dir/leak.txt",
        "/missing.txt",
        "/img",
      ]) {
        expect(server().answer(request(path), path), path).toBeNull();
      }
    });
  });

  it("dev reads the disk per request: an added file shows at once", () => {
    const live = createPublicServer(join(root, "app", "public"), { live: true });
    expect(live.answer(request("/late.txt"), "/late.txt")).toBeNull();
    write("app/public/late.txt", "late\n");
    expect(live.answer(request("/late.txt"), "/late.txt")?.status).toBe(200);
    rmSync(join(root, "app", "public", "late.txt"));
  });

  it("start lists files once and builds a Bun routes entry for each routable one", () => {
    const listed = createPublicServer(join(root, "app", "public"), { live: false });
    const routes = listed.routes(() => false);
    expect(Object.keys(routes).sort()).toEqual([
      "/.well-known/acme-challenge/token-1",
      "/.well-known/security.txt",
      "/alias.txt",
      "/docs/guide.pdf",
      "/img/logo.png",
      "/my%20file.txt",
      "/robots.txt",
    ]);
    expect(Object.keys(routes["/robots.txt"] ?? {}).sort()).toEqual(["GET", "HEAD"]);
    expect(Object.keys(listed.routes((path) => Object.is(path, "/robots.txt")))).not.toContain(
      "/robots.txt",
    );
  });

  describe("start - the fetch fallback for names Bun cannot key", () => {
    let dir: string;

    beforeEach(() => {
      dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-public-fallback-")));
      writeFileSync(join(dir, "plain.txt"), "plain\n");
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it("answers only an unkeyable name; Bun's router has the rest", () => {
      writeFileSync(join(dir, "a:b.txt"), "colon\n");
      const start = createPublicServer(dir, { live: false });
      expect(Object.keys(start.routes(() => false))).toEqual(["/plain.txt"]);
      expect(start.answer(request("/a:b.txt"), "/a:b.txt")?.status).toBe(200);
      expect(start.answer(request("/plain.txt"), "/plain.txt")).toBeNull();
    });

    it("answers nothing when every name is keyable", () => {
      const start = createPublicServer(dir, { live: false });
      expect(start.answer(request("/plain.txt"), "/plain.txt")).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// Task 3: small files are held in memory in fast start
// ---------------------------------------------------------------------------

describe("readMemoryLimits() - publicMaxMemoryBytes", () => {
  it("defaults to 256 KB per file and 32 MB in all", () => {
    expect(readMemoryLimits(undefined)).toEqual({ file: 256 * 1024, total: 32 * 1024 * 1024 });
  });

  it("takes a number as the per-file limit, or an object for either", () => {
    expect(readMemoryLimits(1000)).toEqual({ file: 1000, total: 32 * 1024 * 1024 });
    expect(readMemoryLimits(0)).toEqual({ file: 0, total: 32 * 1024 * 1024 });
    expect(readMemoryLimits({ total: 500 })).toEqual({ file: 256 * 1024, total: 500 });
    expect(readMemoryLimits({ file: 10, total: 20 })).toEqual({ file: 10, total: 20 });
  });

  it("refuses anything else, naming the setting", () => {
    for (const bad of [-1, 1.5, "1kb", true, { file: -2 }, { total: "x" }, null]) {
      expect(() => readMemoryLimits(bad), String(bad)).toThrow("publicMaxMemoryBytes");
    }
  });
});

describe("createPublicServer() - in-memory routes for fast start", () => {
  let dir: string;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-public-memory-")));
    writeFileSync(join(dir, "a.txt"), "aaaaaaaaa\n");
    writeFileSync(join(dir, "b.txt"), "bbbbbbbbb\n");
    writeFileSync(join(dir, "big.bin"), new Uint8Array(300 * 1024).fill(7));
    writeFileSync(join(dir, "empty.txt"), "");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  type Routes = ReturnType<ReturnType<typeof createPublicServer>["routes"]>;

  // An in-memory response still has its body once the file is gone; a file response does not.
  async function bodyAfterDelete(routes: Routes, key: string): Promise<string | null> {
    try {
      return (await routes[key]?.GET.clone().text()) ?? null;
    } catch {
      return null;
    }
  }

  function deleteAll(): void {
    for (const name of ["a.txt", "b.txt", "big.bin", "empty.txt"]) rmSync(join(dir, name));
  }

  function routesWith(memory: { file: number; total: number }): Routes {
    return createPublicServer(dir, { live: false, memory }).routes(() => false);
  }

  it("reads a small file once at startup; a large one stays a file response", async () => {
    const routes = routesWith(readMemoryLimits(undefined));
    deleteAll();
    expect(await bodyAfterDelete(routes, "/a.txt")).toBe("aaaaaaaaa\n");
    expect(await bodyAfterDelete(routes, "/big.bin")).toBeNull();
  });

  it("keeps the headers on an in-memory response", () => {
    const headers = routesWith(readMemoryLimits(undefined))["/a.txt"]?.GET.headers;
    expect(headers?.get("cache-control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(headers?.get("etag")).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
    expect(headers?.get("content-type")).toStartWith("text/plain");
  });

  it("stops holding files once the total budget is spent", async () => {
    const routes = routesWith({ file: 100, total: 15 });
    deleteAll();
    expect(await bodyAfterDelete(routes, "/a.txt")).toBe("aaaaaaaaa\n");
    expect(await bodyAfterDelete(routes, "/b.txt")).toBeNull();
  });

  it("heldBytes(): what routes() read into memory, for compression's share of the budget", () => {
    const server = createPublicServer(dir, { live: false, memory: { file: 100, total: 15 } });
    expect(server.heldBytes()).toBe(0);
    server.routes(() => false);
    expect(server.heldBytes()).toBe(10);
  });

  it("a per-file limit of 0 holds nothing in memory", async () => {
    const routes = routesWith(readMemoryLimits(0));
    const noTotal = routesWith({ file: 100, total: 0 });
    const held = routesWith({ file: 100, total: 100 });
    deleteAll();
    expect(await bodyAfterDelete(routes, "/a.txt")).toBeNull();
    expect(await bodyAfterDelete(routes, "/empty.txt")).toBeNull();
    // The control: with room, an empty file is held and reads back empty.
    expect(await bodyAfterDelete(held, "/empty.txt")).toBe("");
    expect(await bodyAfterDelete(noTotal, "/empty.txt")).toBeNull();
  });
});
