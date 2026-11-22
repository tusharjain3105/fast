import { describe, expect, it } from "bun:test";

import { type TrustedHtml, trustedHtml } from "../../src/dom/trusted-html";
import { compute } from "../../src/reactivity/compute";
import { state } from "../../src/reactivity/state";

// ---------------------------------------------------------------------------
// innerHTML takes a TrustedHtml, or a reactive of one, and never children. These
// functions are never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function accepted(html: TrustedHtml, body: string): unknown[] {
  const live = state(trustedHtml(body));
  return [
    <article class="prose" innerHTML={html} />,
    <div innerHTML={trustedHtml(body)}></div>,
    <section innerHTML={compute(() => trustedHtml(body))} />,
    <p innerHTML={live} />,
    <td innerHTML={html} colSpan={2} />,
    <a href="/" innerHTML={html} />,
    <div>{body}</div>,
  ];
}

function refused(html: TrustedHtml, body: string): unknown[] {
  return [
    // @ts-expect-error - a plain string is not TrustedHtml
    <div innerHTML={body} />,
    // @ts-expect-error - a reactive plain string is not TrustedHtml
    <div innerHTML={compute(() => body)} />,
    // @ts-expect-error - innerHTML replaces the children, so both is an error
    <div innerHTML={html}>child</div>,
    // @ts-expect-error - an element child too
    <li innerHTML={html}>
      <b>child</b>
    </li>,
  ];
}

describe("innerHTML types", () => {
  it("compiles (tsc is the test)", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof refused).toBe("function");
  });
});
