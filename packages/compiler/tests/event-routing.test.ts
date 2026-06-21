import { describe, expect, it } from "bun:test";

import { LIFECYCLE_EVENT_NAMES, transform } from "../src/index";

// ---------------------------------------------------------------------------
// Event prop handling.
//
// As of the PRD-36 hydration fix, PLAIN onX handlers are LEFT as JSX props so
// h() handles them uniformly (SSR data-fast-ev tagging, hydration event-map
// collection, CSR listener attachment). Only events carrying a MODIFIER
// (e.g. onDebouncedChange:300) are extracted into an IIFE — h() can't recover
// the modifier arg from a prop. Event handler bodies are never compute-wrapped.
// ---------------------------------------------------------------------------

describe("compiler event routing", () => {
  it("LIFECYCLE_EVENT_NAMES contains mount, unmount, render, beforerender", () => {
    expect(LIFECYCLE_EVENT_NAMES.has("mount")).toBe(true);
    expect(LIFECYCLE_EVENT_NAMES.has("unmount")).toBe(true);
    expect(LIFECYCLE_EVENT_NAMES.has("render")).toBe(true);
    expect(LIFECYCLE_EVENT_NAMES.has("beforerender")).toBe(true);
  });

  it("plain onClick is left as a JSX prop (not extracted)", () => {
    const src = `function Foo() { return <button onClick={handleClick}>click</button>; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain("onClick={handleClick}");
    expect(code).not.toContain("registerEvent(__el");
    expect(hasEventRouting).toBe(false);
  });

  it("plain onMount is left as a JSX prop (h handles lifecycle)", () => {
    const src = `function Foo() { return <div onMount={handleMount}>hi</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("onMount={handleMount}");
    expect(code).not.toContain("registerLifecycle(__el");
  });

  it("event handler bodies are NOT compute-wrapped even when they read .value", () => {
    const src = `import { state } from "@fast/core";
function Foo() { const c = state(0); return <button onClick={() => c.value++}>go</button>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("onClick={() => c.value++}");
    expect(code).not.toContain("compute(() => () =>");
  });

  it("multiple plain handlers on one element all stay as props", () => {
    const src = `function Foo() { return <div onMount={m} onClick={c}>hi</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("onMount={m}");
    expect(code).toContain("onClick={c}");
    expect(code).not.toContain("registerEvent(__el");
    expect(code).not.toContain("registerLifecycle(__el");
  });

  it("modifier events ARE extracted (h can't recover the modifier)", () => {
    const src = `function Foo() { return <input onDebouncedChange:300={onChange} />; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain("registerDebouncedChange(__el, onChange, 300)");
    expect(hasEventRouting).toBe(true);
  });

  it("hasEventRouting is false when only plain events exist", () => {
    const { hasEventRouting } = transform(
      "test.tsx",
      `function Foo() { return <button onClick={fn}>go</button>; }`,
    );
    expect(hasEventRouting).toBe(false);
  });

  it("hasEventRouting is false when no event props exist", () => {
    const { hasEventRouting } = transform(
      "test.tsx",
      `function Foo() { return <div>static</div>; }`,
    );
    expect(hasEventRouting).toBe(false);
  });

  it("non-event props are preserved alongside plain handlers", () => {
    const src = `function Foo() { return <button onClick={fn} className="btn">go</button>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("onClick={fn}");
    expect(code).toContain('className="btn"');
  });
});
