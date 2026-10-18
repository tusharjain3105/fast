import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { resolveTitle, type TitleTemplateFor } from "../../src/router/title";

const noop = { params: {}, data: undefined };

// ---------------------------------------------------------------------------
// Task 1: precedence
// ---------------------------------------------------------------------------

describe("resolveTitle(): precedence", () => {
  it("returns undefined when nothing sets a title", () => {
    expect(resolveTitle({ page: {}, layouts: [{}], config: {}, ...noop })).toBeUndefined();
  });

  it("page title wins over layout and config", () => {
    expect(
      resolveTitle({
        page: { title: "Page" },
        layouts: [{ title: "Layout" }],
        config: { title: "Config" },
        ...noop,
      }),
    ).toBe("Page");
  });

  it("nearest layout title wins over outer layouts and config", () => {
    expect(
      resolveTitle({
        page: {},
        layouts: [{ title: "Outer" }, { title: "Inner" }],
        config: { title: "Config" },
        ...noop,
      }),
    ).toBe("Inner");
  });

  it("config title is the fallback", () => {
    expect(resolveTitle({ page: {}, layouts: [{}], config: { title: "Config" }, ...noop })).toBe(
      "Config",
    );
  });

  it("calls a title function with params and the loader data as the second argument", () => {
    const title = (params: { id: string }, ctx: { data: { name: string } }): string =>
      `${params.id}:${ctx.data.name}`;
    expect(
      resolveTitle({ page: { title }, layouts: [], params: { id: "7" }, data: { name: "Ada" } }),
    ).toBe("7:Ada");
  });

  it("a title(params) function that ignores the second argument keeps working", () => {
    expect(
      resolveTitle({
        page: { title: (p: { id: string }) => `Post ${p.id}` },
        layouts: [],
        params: { id: "3" },
        data: undefined,
      }),
    ).toBe("Post 3");
  });
});

// ---------------------------------------------------------------------------
// Task 1: templates
// ---------------------------------------------------------------------------

describe("resolveTitle(): titleTemplate", () => {
  it("wraps the page title in a layout template", () => {
    expect(
      resolveTitle({
        page: { title: "About" },
        layouts: [{ titleTemplate: "%s | Site" }],
        ...noop,
      }),
    ).toBe("About | Site");
  });

  it("chains nested layouts inner to outer, then the config template", () => {
    expect(
      resolveTitle({
        page: { title: "Order 42" },
        layouts: [{ titleTemplate: "%s | Outer" }, { titleTemplate: "%s - Account" }],
        config: { titleTemplate: "%s | Riffline" },
        ...noop,
      }),
    ).toBe("Order 42 - Account | Outer | Riffline");
  });

  it("templates a layout title too", () => {
    expect(
      resolveTitle({
        page: {},
        layouts: [{ title: "Account", titleTemplate: "%s | Site" }],
        ...noop,
      }),
    ).toBe("Account | Site");
  });

  it("titleTemplate false in config disables every template, layouts included", () => {
    expect(
      resolveTitle({
        page: { title: "About" },
        layouts: [{ titleTemplate: "%s | Site" }],
        config: { titleTemplate: false },
        ...noop,
      }),
    ).toBe("About");
  });

  it("does not run the config title fallback through any template", () => {
    expect(
      resolveTitle({
        page: {},
        layouts: [{ titleTemplate: "%s | Site" }],
        config: { title: "Riffline", titleTemplate: "%s | Riffline" },
        ...noop,
      }),
    ).toBe("Riffline");
  });

  it("inserts the title literally, so $ patterns in it are not expanded", () => {
    expect(
      resolveTitle({
        page: { title: "Costs $& more" },
        layouts: [{ titleTemplate: "%s | Site" }],
        ...noop,
      }),
    ).toBe("Costs $& more | Site");
  });
});

// ---------------------------------------------------------------------------
// Task 1: %s validation
// ---------------------------------------------------------------------------

describe("resolveTitle(): %s validation", () => {
  it("throws naming a layout titleTemplate with no %s", () => {
    expect(() =>
      resolveTitle({ page: { title: "A" }, layouts: [{ titleTemplate: "Site" }], ...noop }),
    ).toThrow(/layout titleTemplate.*exactly one "%s"/);
  });

  it("throws naming a config titleTemplate with two %s", () => {
    expect(() =>
      resolveTitle({
        page: { title: "A" },
        layouts: [],
        config: { titleTemplate: "%s | %s" },
        ...noop,
      }),
    ).toThrow(/config titleTemplate.*exactly one "%s"/);
  });

  it("names the layout file when the caller passes it", () => {
    expect(() =>
      resolveTitle({
        page: { title: "A" },
        layouts: [{ titleTemplate: "Site", file: "routes/shop/_layout.tsx" }],
        ...noop,
      }),
    ).toThrow('routes/shop/_layout.tsx titleTemplate must be a string containing exactly one "%s"');
  });

  it("throws on a non-string, non-false template", () => {
    expect(() =>
      resolveTitle({
        page: { title: "A" },
        layouts: [{ titleTemplate: 5 as unknown as string }],
        ...noop,
      }),
    ).toThrow(/layout titleTemplate/);
  });

  it("checks templates at the type level where a literal allows it", () => {
    const ok: TitleTemplateFor<"%s | Site"> = "%s | Site";
    // @ts-expect-error no %s
    const none: TitleTemplateFor<"Site"> = "Site";
    // @ts-expect-error two %s
    const two: TitleTemplateFor<"%s %s"> = "%s %s";
    expect([ok, none, two]).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Task 1: a throwing title
// ---------------------------------------------------------------------------

describe("resolveTitle(): a throwing title", () => {
  let errorSpy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    errorSpy = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  it("logs the error and falls back to the layout title", () => {
    const title = (): string => {
      throw new Error("boom");
    };
    expect(resolveTitle({ page: { title }, layouts: [{ title: "Layout" }], ...noop })).toBe(
      "Layout",
    );
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("falls through to the config title when every level throws", () => {
    const title = (): string => {
      throw new Error("boom");
    };
    expect(
      resolveTitle({
        page: { title },
        layouts: [{ title }],
        config: { title: "Config" },
        ...noop,
      }),
    ).toBe("Config");
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("returns undefined when everything throws and no config title exists", () => {
    const title = (): string => {
      throw new Error("boom");
    };
    expect(resolveTitle({ page: { title }, layouts: [], ...noop })).toBeUndefined();
  });
});
