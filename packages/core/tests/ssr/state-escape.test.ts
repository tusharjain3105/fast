import { describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { renderToString } from "../../src/ssr/render";

// Review Focus 3: loader data is user content, and it lands inside a script tag.
describe("renderToString() - state script escaping", () => {
  it("keeps a </script> inside state from closing the script", async () => {
    const evil = "</script><script>alert(1)</script>";
    const html = await renderToString(() => h("p", {}, "ok"), { state: { evil } });
    expect(html).not.toContain("</script><script>alert(1)");
    const json = html.match(
      /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/,
    )?.[1];
    expect(JSON.parse(json ?? "{}").evil).toBe(evil);
  });
});
