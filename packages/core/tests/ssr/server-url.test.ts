import { describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { url } from "../../src/router/url";
import { runWithServerUrl } from "../../src/ssr/server-url";

// PRD-69 root cause: url.params froze on first read and was one per process.

function read(slug: string, delay: number): Promise<string> {
  return runWithServerUrl(
    new Request(`http://localhost/articles/${slug}?tab=${slug}`),
    "/articles/:slug",
    async () => {
      await Bun.sleep(delay);
      return `${url.params.slug}|${url.query.tab}|${url.pathname}`;
    },
  );
}

describe("runWithServerUrl() - per-request url on the server", () => {
  it("SSR mode - gives each concurrent request its own params", async () => {
    _setSSR(true);
    const [first, second] = await Promise.all([read("hello-fast", 20), read("why-no-vdom", 1)]);
    expect(first).toBe("hello-fast|hello-fast|/articles/hello-fast");
    expect(second).toBe("why-no-vdom|why-no-vdom|/articles/why-no-vdom");
  });

  it("SSR mode - does not freeze params after the first read", async () => {
    _setSSR(true);
    expect(await read("one", 0)).toBe("one|one|/articles/one");
    expect(await read("two", 0)).toBe("two|two|/articles/two");
  });

  it("SSR mode - decodes params and fills catch-alls as matchPath does", async () => {
    _setSSR(true);
    const decoded = await runWithServerUrl(
      new Request("http://localhost/u/caf%C3%A9/"),
      "/u/:id",
      async () => url.params,
    );
    expect(decoded).toEqual({ id: "café" });
    const rest = await runWithServerUrl(
      new Request("http://localhost/docs/a/b"),
      "/docs/*slug",
      async () => url.params,
    );
    expect(rest).toEqual({ slug: ["a", "b"] });
  });
});
