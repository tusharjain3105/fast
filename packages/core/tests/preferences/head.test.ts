// PRD-144: the head script Fast generates from `preferences`, run in a DOM, and the server's
// copy of its rules.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";

import {
  preferenceHead,
  preferenceHtmlAttributes,
  preferenceScript,
} from "../../src/preferences/head";
import {
  type PreferenceSpec,
  readPreferenceSpecs,
  validPreference,
} from "../../src/preferences/spec";
import { _INLINE_MARK, _sealInline } from "../../src/ssr/inline-sources";

type HappyWindow = {
  happyDOM: { setURL(url: string): void; settings: { device: { prefersColorScheme: string } } };
  __fastPrefs?: { c: Record<string, unknown>; s(name: string, value: unknown): boolean };
};

const happy = window as unknown as HappyWindow;

function example(): Record<string, unknown> {
  return {
    theme: {
      values: ["light", "dark"],
      default: "system",
      system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
    },
    fontScale: {
      type: "number",
      min: 0.8,
      max: 1.6,
      step: 0.05,
      default: 1,
      target: { cssVar: "--font-scale" },
    },
    density: {
      values: ["comfortable", "compact"],
      default: "comfortable",
      apply: (value: string, html: HTMLElement) =>
        html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px"),
    },
    accent: { type: "string", pattern: /#[0-9a-f]{6}/i, default: "#336699", target: "data-accent" },
    layout: { values: ["wide", "narrow"], default: "wide", target: { class: "layout-" } },
  };
}

function clearDocument(): void {
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (name) document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
  const html = document.documentElement;
  for (const name of html.getAttributeNames()) html.removeAttribute(name);
  delete happy.__fastPrefs;
}

function run(specs: readonly PreferenceSpec[], cookies: Record<string, string> = {}): HTMLElement {
  for (const [name, value] of Object.entries(cookies)) {
    document.cookie = `fast-pref-${name}=${encodeURIComponent(value)}; Path=/`;
  }
  // The script as a browser runs it: its text, in the page's global scope.
  new Function(preferenceScript(specs))();
  return document.documentElement;
}

beforeEach(() => {
  happy.happyDOM.setURL("http://localhost:3000/");
  happy.happyDOM.settings.device.prefersColorScheme = "light";
  clearDocument();
});
afterEach(clearDocument);

// ---------------------------------------------------------------------------
// Task 1: the spec read from the config
// ---------------------------------------------------------------------------

describe("readPreferenceSpecs(): the declared preferences", () => {
  it("names each cookie, defaults the target to a kebab-cased data attribute, marks colour scheme", () => {
    const specs = readPreferenceSpecs(example());
    expect(specs.map((spec) => spec.cookie)).toEqual([
      "fast-pref-theme",
      "fast-pref-fontScale",
      "fast-pref-density",
      "fast-pref-accent",
      "fast-pref-layout",
    ]);
    expect(specs[0]?.target).toEqual({ attribute: "data-theme" });
    expect(specs[0]?.colorScheme).toEqual({ match: "dark", else: "light" });
    expect(specs[1]?.target).toEqual({ cssVar: "--font-scale" });
    expect(specs[2]?.target).toEqual({ attribute: "data-density" });
    expect(specs[3]?.target).toEqual({ attribute: "data-accent" });
    expect(specs[4]?.target).toEqual({ classPrefix: "layout-" });
  });

  it("copies apply as a function expression, a method too", () => {
    const specs = readPreferenceSpecs({
      a: {
        values: ["x"],
        default: "x",
        apply(value: string, html: HTMLElement) {
          html.title = value;
        },
      },
    });
    expect(specs[0]?.apply?.startsWith("function(value, html)")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 1: deterministic script bytes
// ---------------------------------------------------------------------------

describe("preferenceScript(): fixed per config", () => {
  it("the same config gives the same bytes and hash; another config does not", () => {
    const first = preferenceScript(readPreferenceSpecs(example()));
    const second = preferenceScript(readPreferenceSpecs(example()));
    expect(second).toBe(first);
    const hash = (text: string): string => createHash("sha256").update(text).digest("base64");
    expect(hash(second)).toBe(hash(first));
    const changed = { ...example(), theme: { values: ["light", "dark"], default: "light" } };
    expect(preferenceScript(readPreferenceSpecs(changed))).not.toBe(first);
  });

  it("uses no HTML parsing and no string evaluation", () => {
    const script = preferenceScript(readPreferenceSpecs(example()));
    for (const banned of [
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "eval(",
      "Function(",
      ".write(",
    ]) {
      expect(script).not.toContain(banned);
    }
  });

  it("cannot be closed early by a value", () => {
    const specs = readPreferenceSpecs({
      x: {
        values: ["</script><script>alert(1)</script>"],
        default: "</script><script>alert(1)</script>",
      },
    });
    expect(preferenceScript(specs)).not.toContain("</");
  });

  it("FR4: the PRD example within 1 KB for the theme plus 250 bytes per further preference", () => {
    const prd = example();
    const config = { theme: prd.theme, fontScale: prd.fontScale, density: prd.density };
    const script = preferenceScript(readPreferenceSpecs(config));
    expect(Buffer.byteLength(script)).toBeLessThanOrEqual(1024 + 250 * 2);
  });

  it("is under 1 KB for a theme preference", () => {
    const script = preferenceScript(readPreferenceSpecs({ theme: example().theme }));
    expect(Buffer.byteLength(script)).toBeLessThan(1024);
  });
});

describe("preferenceHead(): the tags first in <head>", () => {
  it("nothing without preferences", () => {
    expect(preferenceHead([], _INLINE_MARK)).toBe("");
  });

  it("the colour-scheme meta when a preference follows prefers-color-scheme, then the marked script", () => {
    const head = preferenceHead(readPreferenceSpecs(example()), _INLINE_MARK);
    expect(head).toStartWith(
      `<meta name="color-scheme" content="light dark"><script data-fast-prefs="`,
    );
    expect(head).toContain(`${_INLINE_MARK}>`);
    const plain = preferenceHead(readPreferenceSpecs({ density: example().density }), _INLINE_MARK);
    expect(plain).toStartWith(
      `<script data-fast-prefs="{&quot;density&quot;:{&quot;d&quot;:&quot;comfortable&quot;}}"${_INLINE_MARK}>`,
    );
  });

  it("the defaults attribute holds no < or >, so a range query still seals", () => {
    const specs = readPreferenceSpecs({
      layout: {
        values: ["wide", "narrow"],
        default: "system",
        system: { query: "(width > 40em)", match: "wide", else: "narrow" },
      },
    });
    const head = preferenceHead(specs, _INLINE_MARK);
    const attribute = /data-fast-prefs="([^"]*)"/.exec(head)?.[1] ?? "";
    expect(attribute).not.toMatch(/[<>]/);
    expect(JSON.parse(attribute.replaceAll("&quot;", '"')).layout.q).toBe("(width > 40em)");
    expect(_sealInline(head, "hash").sources.scriptSrc.length).toBe(1);
  });

  it("is hashed on a cached page and nonced on an ssr page", () => {
    const script = preferenceScript(readPreferenceSpecs(example()));
    const html = `<head>${preferenceHead(readPreferenceSpecs(example()), _INLINE_MARK)}</head>`;
    const hashed = _sealInline(html, "hash");
    const digest = createHash("sha256").update(script).digest("base64");
    expect(hashed.sources.scriptSrc).toEqual([`'sha256-${digest}'`]);
    expect(hashed.html).toContain(`>${script}</script>`);
    const nonced = _sealInline(html, "nonce");
    const nonce = /nonce="([^"]+)"/.exec(nonced.html)?.[1];
    expect(nonced.sources.scriptSrc).toEqual([`'nonce-${nonce}'`]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the script in a page
// ---------------------------------------------------------------------------

describe("the head script: applying choices", () => {
  it("no cookie: defaults, system following the media query, apply run", () => {
    const html = run(readPreferenceSpecs(example()));
    expect(html.getAttribute("data-theme")).toBe("light");
    expect(html.style.getPropertyValue("color-scheme")).toBe("light");
    expect(html.style.getPropertyValue("--font-scale")).toBe("1");
    expect(html.getAttribute("data-density")).toBe("comfortable");
    expect(html.style.getPropertyValue("--row-h")).toBe("40px");
    expect(html.getAttribute("data-accent")).toBe("#336699");
    expect(html.classList.contains("layout-wide")).toBe(true);
    expect(happy.__fastPrefs?.c.theme).toBe("system");
  });

  it("system follows a dark OS", () => {
    happy.happyDOM.settings.device.prefersColorScheme = "dark";
    const html = run(readPreferenceSpecs(example()));
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(html.style.getPropertyValue("color-scheme")).toBe("dark");
  });

  it("valid cookies: each stored choice applied", () => {
    const html = run(readPreferenceSpecs(example()), {
      theme: "dark",
      fontScale: "1.25",
      density: "compact",
      accent: "#AABBCC",
      layout: "narrow",
    });
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(html.style.getPropertyValue("color-scheme")).toBe("dark");
    expect(html.style.getPropertyValue("--font-scale")).toBe("1.25");
    expect(html.getAttribute("data-density")).toBe("compact");
    expect(html.style.getPropertyValue("--row-h")).toBe("28px");
    expect(html.getAttribute("data-accent")).toBe("#AABBCC");
    expect(html.classList.contains("layout-narrow")).toBe(true);
    expect(html.classList.contains("layout-wide")).toBe(false);
  });

  const TAMPERED: [string, string][] = [
    ["theme", "blue"],
    ["theme", '"><script>alert(1)</script>'],
    ["fontScale", "2"],
    ["fontScale", "0.5"],
    ["fontScale", "1.23"],
    ["fontScale", "1e0"],
    ["fontScale", "0x1"],
    ["fontScale", "Infinity"],
    ["density", " compact"],
    ["accent", "#12345"],
    ["accent", "#123456;color:red"],
    ["accent", `#123456${"a".repeat(300)}`],
    ["layout", "narrow wide"],
  ];

  for (const [name, value] of TAMPERED) {
    it(`a tampered cookie changes nothing: ${name}=${JSON.stringify(value).slice(0, 40)}`, () => {
      const clean = run(readPreferenceSpecs(example())).outerHTML;
      clearDocument();
      const html = run(readPreferenceSpecs(example()), { [name]: value });
      expect(html.outerHTML).toBe(clean);
    });
  }

  it("a malformed escape in a cookie is ignored", () => {
    document.cookie = "fast-pref-theme=%E0%A4%A; Path=/";
    const html = run(readPreferenceSpecs(example()));
    expect(html.getAttribute("data-theme")).toBe("light");
  });

  it("a system choice follows the OS when it changes", () => {
    const real = globalThis.matchMedia;
    const lists: MediaQueryList[] = [];
    globalThis.matchMedia = (query: string): MediaQueryList => {
      const list = real(query);
      lists.push(list);
      return list;
    };
    try {
      const html = run(readPreferenceSpecs(example()));
      expect(html.getAttribute("data-theme")).toBe("light");
      happy.happyDOM.settings.device.prefersColorScheme = "dark";
      for (const list of lists) list.dispatchEvent(new Event("change"));
      expect(html.getAttribute("data-theme")).toBe("dark");
      // A stored choice no longer follows the OS.
      happy.__fastPrefs?.s("theme", "light");
      for (const list of lists) list.dispatchEvent(new Event("change"));
      expect(html.getAttribute("data-theme")).toBe("light");
    } finally {
      globalThis.matchMedia = real;
    }
  });

  it("window.__fastPrefs.s applies a valid value and refuses anything else", () => {
    const html = run(readPreferenceSpecs(example()));
    const api = happy.__fastPrefs;
    expect(api?.s("theme", "dark")).toBe(true);
    expect(html.getAttribute("data-theme")).toBe("dark");
    expect(api?.s("theme", "blue")).toBe(false);
    expect(api?.s("fontScale", 1.3)).toBe(true);
    expect(html.style.getPropertyValue("--font-scale")).toBe("1.3");
    expect(api?.s("fontScale", 1.31)).toBe(false);
    expect(html.getAttribute("data-theme")).toBe("dark");
  });
});

// ---------------------------------------------------------------------------
// Task 1: the server applies the script's rules
// ---------------------------------------------------------------------------

describe("validPreference(): the same rules as the head script", () => {
  const inputs: [string, string][] = [
    ["theme", "dark"],
    ["theme", "system"],
    ["theme", "blue"],
    ["fontScale", "1.05"],
    ["fontScale", "1.23"],
    ["fontScale", "-1"],
    ["fontScale", "1e0"],
    ["density", "compact"],
    ["accent", "#abcdef"],
    ["accent", "nope"],
    ["layout", "wide"],
  ];

  it("keeps and refuses what the script keeps and refuses", () => {
    const specs = readPreferenceSpecs(example());
    run(specs);
    const api = happy.__fastPrefs;
    for (const [name, value] of inputs) {
      const spec = specs.find((candidate) => candidate.name === name) as PreferenceSpec;
      expect([name, value, validPreference(spec, value) !== undefined]).toEqual([
        name,
        value,
        api?.s(name, value) === true,
      ]);
    }
  });
});

describe("preferenceHtmlAttributes(): an ssr page's <html> from the request cookies", () => {
  it("each valid choice or the default; system left to the script", () => {
    const specs = readPreferenceSpecs(example());
    expect(
      preferenceHtmlAttributes(
        specs,
        { "fast-pref-theme": "dark", "fast-pref-fontScale": "1.2", "fast-pref-layout": "narrow" },
        { styleAttributes: true },
      ),
    ).toBe(
      ' data-theme="dark" data-density="comfortable" data-accent="#336699" class="layout-narrow" style="color-scheme:dark;--font-scale:1.2"',
    );
    expect(preferenceHtmlAttributes(specs, {}, { styleAttributes: true })).toBe(
      ' data-density="comfortable" data-accent="#336699" class="layout-wide" style="--font-scale:1"',
    );
  });

  it("ignores tampered values and escapes what it writes", () => {
    const specs = readPreferenceSpecs({
      theme: example().theme,
      label: { type: "string", pattern: /[^<]*/, default: "x" },
    });
    expect(
      preferenceHtmlAttributes(
        specs,
        { "fast-pref-theme": '"><script>', "fast-pref-label": 'a"b&c' },
        { styleAttributes: true },
      ),
    ).toBe(' data-label="a&quot;b&amp;c"');
  });

  it("no style attribute when the CSP blocks them", () => {
    const specs = readPreferenceSpecs({ fontScale: example().fontScale });
    expect(preferenceHtmlAttributes(specs, {}, { styleAttributes: false })).toBe("");
  });
});
