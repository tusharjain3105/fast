// Dev-server hot updates.
//
// Every file change used to send "reload", and the client answered with
// location.reload(). That is a full navigation: the document is torn down and
// rebuilt, which flickers, and every state() and store() is destroyed with it,
// so the page comes back at its server-rendered initial values. For a stylesheet
// edit none of that is necessary.

import { describe, expect, it } from "bun:test";

import { _PER_REQUEST_MARK } from "../../core/src/ssr/inline-sources";
import {
  clientScript,
  compileErrorModuleSource,
  cssImportModule,
  encode,
  mergePending,
  planChange,
  planProjectChange,
  shouldIgnore,
  stampImports,
  styleTag,
  watchesOutsideRoutes,
} from "../src/hmr";

describe("encode", () => {
  it("keeps the plain reload message, so an older client still understands it", () => {
    expect(encode({ kind: "reload" })).toBe("reload");
  });

  it("prefixes a css swap with its kind", () => {
    expect(encode({ kind: "css", href: "global.css" })).toBe("css:global.css");
  });
});

describe("styleTag", () => {
  it("records the source so the client can find the tag to swap", () => {
    expect(styleTag("routes/global.css", "body{color:red}")).toBe(
      `<style id="/routes/global.css" data-ssr-style data-href="routes/global.css"${_PER_REQUEST_MARK}>body{color:red}</style>`,
    );
  });

  it("escapes a quote in the path rather than breaking out of the attribute", () => {
    expect(styleTag('a".css', "x{}")).toContain('data-href="a&quot;.css"');
  });
});

describe("clientScript", () => {
  const script = clientScript("/__fast_hmr");

  it("connects to the given path", () => {
    expect(script).toContain("/__fast_hmr");
  });

  it("swaps the stylesheet instead of reloading on a css message", () => {
    expect(script).toContain("css:");
    expect(script).toContain("data-href");
  });

  it("finds the tag dev actually creates, which is keyed by id not data-href", () => {
    // An imported stylesheet is served as a JS module that creates
    // <style id="/routes/global.css">. Looking only for data-href finds nothing
    // and every style edit falls through to a reload.
    expect(script).toContain("getElementById");
  });

  it("busts the cache when refetching, or the swap fetches the old bytes", () => {
    expect(script).toMatch(/[?&]t=/);
  });

  it("falls back to a reload when the changed stylesheet is not on the page", () => {
    // A newly imported stylesheet has no tag to swap, and the page needs the
    // server to render one.
    expect(script).toContain("location.reload()");
  });

  it("does not reload in a loop while the server is down", () => {
    // The old onclose scheduled an unconditional reload every second, so a
    // restarting dev server flickered repeatedly. Reconnect instead, and reload
    // once only after the socket is actually back.
    expect(script).not.toMatch(/onclose[\s\S]{0,200}location\.reload\(\)/);
  });
});

describe("shouldIgnore", () => {
  // Editors do not simply write the file. Many write a sidecar next to it and
  // rename, or leave a backup behind. The watcher sees those names too, and a
  // name that is not a stylesheet asks for a full reload, which then wins the
  // debounce over the real stylesheet change that arrives a millisecond later.
  // Observed against apps/temp:
  //   [hmr] rename: global.css.tmp12345  -> reload
  //   [hmr] rename: global.css           -> css swap, already superseded
  it("ignores an atomic-save temp file", () => {
    expect(shouldIgnore("global.css.tmp12345")).toBe(true);
    expect(shouldIgnore("page.tsx.tmp")).toBe(true);
  });

  it("ignores editor backups and swap files", () => {
    expect(shouldIgnore("global.css~")).toBe(true);
    expect(shouldIgnore(".global.css.swp")).toBe(true);
    expect(shouldIgnore(".page.tsx.swx")).toBe(true);
    expect(shouldIgnore("#page.tsx#")).toBe(true);
    expect(shouldIgnore(".#page.tsx")).toBe(true);
  });

  it("ignores JetBrains sidecars", () => {
    expect(shouldIgnore("global.css___jb_tmp___")).toBe(true);
    expect(shouldIgnore("global.css___jb_old___")).toBe(true);
  });

  it("ignores vim's numeric probe file and .DS_Store", () => {
    expect(shouldIgnore("4913")).toBe(true);
    expect(shouldIgnore(".DS_Store")).toBe(true);
  });

  it("does not ignore real source files", () => {
    expect(shouldIgnore("global.css")).toBe(false);
    expect(shouldIgnore("page.tsx")).toBe(false);
    expect(shouldIgnore("_ui/card.tsx")).toBe(false);
    expect(shouldIgnore("nested/dir/route.ts")).toBe(false);
  });

  it("judges the basename, not the directory", () => {
    expect(shouldIgnore("_ui/global.css.tmp99")).toBe(true);
    expect(shouldIgnore("tmp/page.tsx")).toBe(false);
  });
});

// --- Module updates (PRD-46 criteria 3 and 4) ---
//
// A component edit reloaded the page like everything else, which is the flicker
// and the state reset. These cover the wire protocol and the decision of when a
// change can be swapped instead.

describe("planChange", () => {
  const noGraph = { affectedBy: (m: string) => [m], reloadOnly: () => false };

  it("still swaps a stylesheet rather than updating modules", () => {
    expect(planChange("global.css", noGraph, "1")).toEqual({ kind: "css", href: "global.css" });
    expect(planChange("_ui/card.css", noGraph, "1")).toEqual({ kind: "css", href: "_ui/card.css" });
    expect(planChange("Theme.CSS", noGraph, "1").kind).toBe("css");
  });

  it("does not treat a file that merely contains .css as a stylesheet", () => {
    // "styles.css.ts" is a TypeScript module. Swapping it as a stylesheet would
    // leave the page running the old code with no reload to correct it.
    expect(planChange("styles.css.ts", noGraph, "1").kind).toBe("update");
  });

  it("updates the edited component instead of reloading", () => {
    expect(planChange("counter.tsx", noGraph, "7")).toEqual({
      kind: "update",
      modules: ["routes/counter.tsx"],
      version: "7",
      styles: [],
    });
  });

  it("carries every importer of a shared module, so they rebind to it", () => {
    // Criterion 3: editing lib/format.ts has to reach the components that
    // render through it, or the page keeps the old output.
    const graph = {
      affectedBy: (m: string) => (m === "routes/lib/format.ts" ? [m, "routes/counter.tsx"] : [m]),
      reloadOnly: () => false,
    };
    expect(planChange("lib/format.ts", graph, "3")).toEqual({
      kind: "update",
      modules: ["routes/lib/format.ts", "routes/counter.tsx"],
      version: "3",
      styles: [],
    });
  });

  it("updates a .md file's importers: it compiles to a module (PRD-164)", () => {
    const graph = {
      affectedBy: (m: string) => (m === "routes/post.md" ? [m, "routes/blog.tsx"] : [m]),
      reloadOnly: () => false,
    };
    expect(planChange("post.md", graph, "4")).toEqual({
      kind: "update",
      modules: ["routes/post.md", "routes/blog.tsx"],
      version: "4",
      styles: [],
    });
  });

  it("names the module under the directory routesDir names", () => {
    expect(planChange("counter.tsx", noGraph, "7", [], "src/app")).toEqual({
      kind: "update",
      modules: ["src/app/counter.tsx"],
      version: "7",
      styles: [],
    });
  });

  it("reloads for a file that is not a module at all", () => {
    // An image or a JSON fixture cannot be re-imported and swapped.
    expect(planChange("data/seed.json", noGraph, "1")).toEqual({ kind: "reload" });
    expect(planChange("logo.svg", noGraph, "1")).toEqual({ kind: "reload" });
  });

  it("reloads when the edited module only runs on the server", () => {
    const graph = { affectedBy: (m: string) => [m], reloadOnly: () => true };
    expect(planChange("db.server.ts", graph, "1")).toEqual({ kind: "reload" });
  });

  it("reloads when any affected module only runs on the server", () => {
    // The edited file is swappable but one of its importers is a route handler,
    // and swapping the browser's copy leaves the server running old code.
    const graph = {
      affectedBy: (m: string) => [m, "routes/api/route.ts"],
      reloadOnly: (m: string) => m === "routes/api/route.ts",
    };
    expect(planChange("lib/format.ts", graph, "1")).toEqual({ kind: "reload" });
  });
});

describe("encode, for updates", () => {
  it("carries the version and the module list", () => {
    expect(encode({ kind: "update", modules: ["routes/a.tsx"], version: "9", styles: [] })).toBe(
      "update:9:routes/a.tsx:",
    );
  });

  it("separates several modules", () => {
    expect(
      encode({
        kind: "update",
        modules: ["routes/a.tsx", "routes/b.ts"],
        version: "9",
        styles: [],
      }),
    ).toBe("update:9:routes/a.tsx,routes/b.ts:");
  });
});

describe("stampImports", () => {
  it("versions a project import so the fresh module gets the fresh dependency", () => {
    // Without this the browser answers the nested import from its module cache,
    // so a re-imported component still binds the code you just edited away.
    expect(stampImports('import { fmt } from "/routes/lib/format.ts";', "4")).toBe(
      'import { fmt } from "/routes/lib/format.ts?v=4";',
    );
  });

  it("versions a re-export too", () => {
    expect(stampImports('export { a } from "/routes/a.ts";', "4")).toBe(
      'export { a } from "/routes/a.ts?v=4";',
    );
  });

  it("versions a dynamic import", () => {
    expect(stampImports('import("/routes/late.tsx")', "4")).toBe('import("/routes/late.tsx?v=4")');
  });

  it("leaves the framework alone, so the registry stays one module", () => {
    // A versioned @fast/core is a second copy of the module holding the
    // instance registry, and the swap would then find nothing mounted.
    expect(stampImports('import { h } from "/@fast/core/index.ts";', "4")).toBe(
      'import { h } from "/@fast/core/index.ts";',
    );
  });

  it("leaves npm packages alone", () => {
    expect(stampImports('import x from "/@npm/zod";', "4")).toBe('import x from "/@npm/zod";');
  });

  it("leaves a bare specifier alone", () => {
    expect(stampImports('import x from "zod";', "4")).toBe('import x from "zod";');
  });

  it("appends to an existing query rather than replacing it", () => {
    expect(stampImports('import "/routes/global.css?import";', "4")).toBe(
      'import "/routes/global.css?import&v=4";',
    );
  });
});

describe("clientScript, on an update", () => {
  const script = clientScript("/__fast_hmr");

  it("re-imports the named modules with the update's version", () => {
    expect(script).toContain("?v=");
  });

  it("loads the swap from the unversioned framework path", () => {
    // Versioning this would load a second registry, empty, and every swap would
    // report no-instances and reload.
    expect(script).toContain("/@fast/core/hmr/apply.ts");
    expect(script).not.toContain("/@fast/core/hmr/apply.ts?v=");
  });

  it("falls back to a reload when the swap refuses", () => {
    expect(script).toContain("location.reload()");
  });

  it("shows a compile error in the overlay instead of reloading, and clears it on the next update", () => {
    // PRD-164: a broken edit (a .md file's frontmatter) stays on the page, named, until fixed.
    expect(script).toContain("err.cause === 'fast-compile-error' && window.__fastShowError");
    expect(script).toContain("window.__fastShowError('Compile error', err.message, '')");
    expect(script).toContain("if (compileErrorShown)");
    expect(script).toContain("document.getElementById('fast-error-overlay')");
  });

  it("still understands the older messages", () => {
    expect(script).toContain("'css:'");
    expect(script).toContain("'reload'");
  });
});

describe("mergePending", () => {
  const css = { kind: "css", href: "global.css" } as const;
  const reload = { kind: "reload" } as const;

  it("takes the new message when nothing is queued", () => {
    expect(mergePending(null, css)).toEqual(css);
  });

  it("keeps a queued reload, because it is already the widest answer", () => {
    expect(mergePending(reload, css)).toEqual(reload);
  });

  it("lets a reload supersede a queued swap", () => {
    expect(mergePending(css, reload)).toEqual(reload);
  });

  it("unions two updates in the same save, so neither edit is dropped", () => {
    // Save-all writes several files inside the debounce window. Replacing the
    // queued update with the newer one silently drops the first file's change,
    // and the page keeps rendering code the developer already edited.
    const merged = mergePending(
      { kind: "update", modules: ["routes/a.tsx"], version: "1", styles: [] },
      { kind: "update", modules: ["routes/b.tsx"], version: "2", styles: [] },
    );
    expect(merged).toEqual({
      kind: "update",
      modules: ["routes/a.tsx", "routes/b.tsx"],
      version: "2",
      styles: [],
    });
  });

  it("does not repeat a module present in both updates", () => {
    const merged = mergePending(
      { kind: "update", modules: ["routes/a.tsx"], version: "1", styles: [] },
      { kind: "update", modules: ["routes/a.tsx", "routes/b.tsx"], version: "2", styles: [] },
    );
    expect(merged).toEqual({
      kind: "update",
      modules: ["routes/a.tsx", "routes/b.tsx"],
      version: "2",
      styles: [],
    });
  });

  it("falls back to a reload when a stylesheet and a module change together", () => {
    // The socket carries one message. Rather than choosing which edit to
    // deliver, deliver both the only way one message can.
    expect(
      mergePending(css, { kind: "update", modules: ["routes/a.tsx"], version: "2", styles: [] }),
    ).toEqual(reload);
    expect(
      mergePending({ kind: "update", modules: ["routes/a.tsx"], version: "1", styles: [] }, css),
    ).toEqual(reload);
  });
});

// ---------------------------------------------------------------------------
// A stylesheet generated from source changes when the source changes
// ---------------------------------------------------------------------------
//
// Tailwind builds its stylesheet from the class names it scans out of every
// source file, so editing a component can add a rule the page does not have.
// The update path re-imported the component and nothing else, so a class used
// for the first time had no rule until the developer reloaded by hand. It
// looked intermittent, because an edit to a file that imports the stylesheet
// carries the stylesheet along with it and heals itself.

describe("planChange, for stylesheets generated from source", () => {
  const noGraph = { affectedBy: (m: string) => [m], reloadOnly: () => false };

  it("carries the generated stylesheets with a component update", () => {
    // Without these the browser swaps the component and keeps the stylesheet it
    // loaded at boot, so a newly used utility class renders unstyled.
    expect(planChange("counter.tsx", noGraph, "7", ["global.css"])).toEqual({
      kind: "update",
      modules: ["routes/counter.tsx"],
      version: "7",
      styles: ["global.css"],
    });
  });

  it("carries every generated stylesheet, not just the first", () => {
    expect(planChange("counter.tsx", noGraph, "7", ["global.css", "admin/theme.css"])).toEqual({
      kind: "update",
      modules: ["routes/counter.tsx"],
      version: "7",
      styles: ["global.css", "admin/theme.css"],
    });
  });

  it("carries none when the project generates no stylesheet", () => {
    // A project with only hand-written CSS cannot have its stylesheet changed
    // by a component edit, so there is nothing to refetch.
    expect(planChange("counter.tsx", noGraph, "7", [])).toEqual({
      kind: "update",
      modules: ["routes/counter.tsx"],
      version: "7",
      styles: [],
    });
  });

  it("leaves a stylesheet edit as its own swap", () => {
    expect(planChange("global.css", noGraph, "1", ["global.css"])).toEqual({
      kind: "css",
      href: "global.css",
    });
  });

  it("leaves a reload alone", () => {
    expect(planChange("data/seed.json", noGraph, "1", ["global.css"])).toEqual({ kind: "reload" });
  });
});

describe("encode, for updates carrying stylesheets", () => {
  it("carries the stylesheets after the modules", () => {
    expect(
      encode({ kind: "update", modules: ["routes/a.tsx"], version: "9", styles: ["global.css"] }),
    ).toBe("update:9:routes/a.tsx:global.css");
  });

  it("separates several stylesheets", () => {
    expect(
      encode({
        kind: "update",
        modules: ["routes/a.tsx"],
        version: "9",
        styles: ["global.css", "admin/theme.css"],
      }),
    ).toBe("update:9:routes/a.tsx:global.css,admin/theme.css");
  });

  it("keeps the separator when there are none, so one parse reads every update", () => {
    expect(encode({ kind: "update", modules: ["routes/a.tsx"], version: "9", styles: [] })).toBe(
      "update:9:routes/a.tsx:",
    );
  });
});

describe("mergePending, for updates carrying stylesheets", () => {
  it("unions the stylesheets of two updates in one save", () => {
    const merged = mergePending(
      { kind: "update", modules: ["routes/a.tsx"], version: "1", styles: ["global.css"] },
      { kind: "update", modules: ["routes/b.tsx"], version: "2", styles: ["admin/theme.css"] },
    );
    expect(merged).toEqual({
      kind: "update",
      modules: ["routes/a.tsx", "routes/b.tsx"],
      version: "2",
      styles: ["global.css", "admin/theme.css"],
    });
  });

  it("does not repeat a stylesheet present in both updates", () => {
    const merged = mergePending(
      { kind: "update", modules: ["routes/a.tsx"], version: "1", styles: ["global.css"] },
      { kind: "update", modules: ["routes/b.tsx"], version: "2", styles: ["global.css"] },
    );
    expect(merged).toEqual({
      kind: "update",
      modules: ["routes/a.tsx", "routes/b.tsx"],
      version: "2",
      styles: ["global.css"],
    });
  });
});

describe("clientScript, refreshing a generated stylesheet", () => {
  const script = clientScript("/__fast_hmr");

  it("reads the stylesheets off an update message", () => {
    expect(script).toContain("refreshStyles");
  });

  it("refetches a stylesheet with a cache-busting query", () => {
    // The browser already has this URL. Without the query it answers from cache
    // and the refetch hands back exactly the stylesheet that is already stale.
    expect(script).toContain("'?t=' + Date.now()");
  });

  it("ignores a stylesheet the page is not carrying instead of reloading", () => {
    // A stylesheet swap reloads on a miss, because the page needs the server to
    // render it. An update is different: the stylesheet simply belongs to
    // another page, and reloading would undo the swap that just succeeded.
    expect(script).toContain("if (found === null) return;");
  });
});

// ---------------------------------------------------------------------------
// Files outside the routes directory
// ---------------------------------------------------------------------------
//
// Components, stores and helpers often live in components/, lib/ or stores/.
// Only routes/ was watched, so an edit there did nothing at all: no swap, no
// reload, and the server kept rendering the old code.

describe("watchesOutsideRoutes", () => {
  it("watches source folders beside routes", () => {
    expect(watchesOutsideRoutes("components/badge.tsx", "routes", "public")).toBe(true);
    expect(watchesOutsideRoutes("stores/global.store.ts", "routes", "public")).toBe(true);
    expect(watchesOutsideRoutes("lib/theme.css", "routes", "public")).toBe(true);
    expect(watchesOutsideRoutes("content/post.md", "routes", "public")).toBe(true);
  });

  it("leaves the routes directory to its own watcher", () => {
    expect(watchesOutsideRoutes("routes/index.tsx", "routes", "public")).toBe(false);
    expect(watchesOutsideRoutes("src/app/index.tsx", "src/app", "public")).toBe(false);
  });

  it("skips dependencies, generated output and dot folders", () => {
    for (const path of [
      "node_modules/zod/index.js",
      ".fast/route-map.ts",
      ".git/index",
      "dist/server.js",
      "public/app.js",
      "test-results/x.ts",
      "playwright-report/index.ts",
      "coverage/lcov.ts",
    ]) {
      expect(watchesOutsideRoutes(path, "routes", "public")).toBe(false);
    }
  });

  it("skips files that are neither modules nor stylesheets", () => {
    // A SQLite write next to the app would otherwise reload the page on every query.
    expect(watchesOutsideRoutes("db/app.sqlite", "routes", "public")).toBe(false);
    expect(watchesOutsideRoutes("db/app.sqlite-wal", "routes", "public")).toBe(false);
    expect(watchesOutsideRoutes("drizzle/0001_init.sql", "routes", "public")).toBe(false);
    expect(watchesOutsideRoutes("types/env.d.ts", "routes", "public")).toBe(false);
  });

  it("skips editor artefacts", () => {
    expect(watchesOutsideRoutes("components/badge.tsx~", "routes", "public")).toBe(false);
  });
});

describe("planProjectChange", () => {
  const noGraph = { affectedBy: (m: string) => [m], reloadOnly: () => false };

  it("swaps a component the browser loaded", () => {
    const graph = {
      affectedBy: (m: string) => [m, "routes/index.tsx"],
      reloadOnly: () => false,
    };
    expect(
      planProjectChange("components/badge.tsx", graph, "4", ["routes/global.css"], {
        browser: true,
        server: true,
      }),
    ).toEqual({
      kind: "update",
      modules: ["components/badge.tsx", "routes/index.tsx"],
      version: "4",
      styles: ["routes/global.css"],
    });
  });

  it("reloads for a module only the server loaded", () => {
    // A query helper the page renders through: no browser copy to swap, but
    // the next render differs.
    expect(
      planProjectChange("lib/queries.ts", noGraph, "1", [], { browser: false, server: true }),
    ).toEqual({ kind: "reload" });
  });

  it("ignores a module the running app never loaded", () => {
    // A test, a script or a seed file is not part of the page.
    expect(
      planProjectChange("e2e/home.spec.ts", noGraph, "1", [], { browser: false, server: false }),
    ).toBeNull();
  });

  it("reloads when a layout imports the module", () => {
    const graph = {
      affectedBy: (m: string) => [m, "routes/_layout.tsx"],
      reloadOnly: (m: string) => m.endsWith("_layout.tsx"),
    };
    expect(
      planProjectChange("stores/global.store.ts", graph, "1", [], { browser: true, server: true }),
    ).toEqual({ kind: "reload" });
  });

  it("swaps a stylesheet the page imported, by its project path", () => {
    expect(
      planProjectChange("styles/theme.css", noGraph, "1", [], { browser: true, server: false }),
    ).toEqual({ kind: "css", href: "styles/theme.css" });
  });

  it("ignores a stylesheet the page never imported", () => {
    expect(
      planProjectChange("styles/unused.css", noGraph, "1", [], { browser: false, server: false }),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// PRD-163: the CSS import module adopts only a real style element
// ---------------------------------------------------------------------------

type FakeElement = { tagName: string; id: string; textContent: string; nonce?: string };

function runCssModule(elements: FakeElement[], id: string, css: string): FakeElement[] {
  const head: FakeElement[] = [];
  const document = {
    getElementById: (wanted: string) => elements.find((el) => el.id === wanted) ?? null,
    querySelectorAll: (selector: string) =>
      Object.is(selector, "style[id]")
        ? [...elements, ...head].filter((el) => el.tagName === "STYLE" && el.id !== "")
        : [],
    querySelector: () => null,
    createElement: (tag: string): FakeElement => ({
      tagName: tag.toUpperCase(),
      id: "",
      textContent: "",
    }),
    head: { appendChild: (el: FakeElement) => void head.push(el) },
  };
  const code = cssImportModule(id, css).replace("export default undefined;", "");
  new Function("document", code)(document);
  return head;
}

describe("cssImportModule", () => {
  it("rewrites the server's style tag in place", () => {
    const style = { tagName: "STYLE", id: "/routes/global.css", textContent: "old" };
    expect(runCssModule([style], "/routes/global.css", "a{}")).toEqual([]);
    expect(style.textContent).toBe("a{}");
  });

  it("an element of another kind with the id is not wiped, and the style still lands", () => {
    const forged = { tagName: "DIV", id: "/routes/global.css", textContent: "post" };
    const added = runCssModule([forged], "/routes/global.css", "a{}");
    expect(forged.textContent).toBe("post");
    expect(added).toHaveLength(1);
    expect(added[0]?.tagName).toBe("STYLE");
    expect(added[0]?.textContent).toBe("a{}");
  });

  it("a forged element ahead of the real style does not block it", () => {
    const forged = { tagName: "P", id: "/routes/global.css", textContent: "post" };
    const style = { tagName: "STYLE", id: "/routes/global.css", textContent: "old" };
    expect(runCssModule([forged, style], "/routes/global.css", "a{}")).toEqual([]);
    expect(forged.textContent).toBe("post");
    expect(style.textContent).toBe("a{}");
  });
});

describe("compileErrorModuleSource", () => {
  it("throws the compiler's message, marked as a compile error", () => {
    const source = compileErrorModuleSource("/app/routes/a.md:2:1: invalid YAML frontmatter");
    let thrown: unknown;
    try {
      new Function(source)();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("/app/routes/a.md:2:1: invalid YAML frontmatter");
    expect((thrown as Error).cause).toBe("fast-compile-error");
    // The dev tests and the overlay read the module as a plain throw.
    expect(source).toStartWith("throw new Error(");
  });
});
