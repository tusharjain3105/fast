import { describe, expect, it } from "bun:test";

import { LIFECYCLE_EVENT_NAMES, transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD Item 5: Compiler differentiation — lifecycle vs delegation routing
// ---------------------------------------------------------------------------

describe("compiler event routing — lifecycle vs delegation differentiation", () => {
  it("LIFECYCLE_EVENT_NAMES contains mount, unmount, render, beforerender", () => {
    expect(LIFECYCLE_EVENT_NAMES.has("mount")).toBe(true);
    expect(LIFECYCLE_EVENT_NAMES.has("unmount")).toBe(true);
    expect(LIFECYCLE_EVENT_NAMES.has("render")).toBe(true);
    expect(LIFECYCLE_EVENT_NAMES.has("beforerender")).toBe(true);
  });

  it("onMount generates registerLifecycle call", () => {
    const src = `function Foo() { return <div onMount={handleMount}>hi</div>; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "mount", handleMount)');
    expect(hasEventRouting).toBe(true);
  });

  it("onClick generates registerEvent call", () => {
    const src = `function Foo() { return <button onClick={handleClick}>click</button>; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain('registerEvent(__el, "click", handleClick)');
    expect(hasEventRouting).toBe(true);
  });

  it("onMount and onClick on same element generate both call signatures", () => {
    const src = `function Foo() { return <div onMount={onM} onClick={onC}>hi</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "mount", onM)');
    expect(code).toContain('registerEvent(__el, "click", onC)');
  });

  it("onUnmount generates registerLifecycle call", () => {
    const src = `function Foo() { return <div onUnmount={cleanup}>bye</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "unmount", cleanup)');
  });

  it("onRender generates registerLifecycle call", () => {
    const src = `function Foo() { return <div onRender={afterPatch} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "render", afterPatch)');
  });

  it("onBeforeRender generates registerLifecycle call", () => {
    const src = `function Foo() { return <div onBeforeRender={guard} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "beforerender", guard)');
  });

  it("unknown event-like prop (onCustomThing) falls through to delegation, not lifecycle", () => {
    const src = `function Foo() { return <div onCustomThing={handler} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerEvent(__el, "customthing", handler)');
    // Check for the call pattern, ignoring the auto-injected import
    expect(code).not.toContain("registerLifecycle(__el");
  });

  it("hasEventRouting is true when event props exist", () => {
    const { hasEventRouting } = transform(
      "test.tsx",
      `function Foo() { return <button onClick={fn}>go</button>; }`,
    );
    expect(hasEventRouting).toBe(true);
  });

  it("hasEventRouting is false when no event props exist", () => {
    const { hasEventRouting } = transform(
      "test.tsx",
      `function Foo() { return <div>static</div>; }`,
    );
    expect(hasEventRouting).toBe(false);
  });

  it("event props are removed from JSX attributes in output", () => {
    const src = `function Foo() { return <button onClick={fn} className="btn">go</button>; }`;
    const { code } = transform("test.tsx", src);
    // onClick should be removed from the JSX attributes
    expect(code).not.toContain("onClick={fn}");
    // className should remain
    expect(code).toContain('className="btn"');
  });

  it("multiple lifecycle events on same element all route correctly", () => {
    const src = `function Foo() { return <div onMount={m} onUnmount={u} onRender={r}>hi</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "mount", m)');
    expect(code).toContain('registerLifecycle(__el, "unmount", u)');
    expect(code).toContain('registerLifecycle(__el, "render", r)');
  });

  it("handles event registration on element following a comment or expression", () => {
    const src = `function Foo() {
      return (
        <div>
          {/* comment */}
          <button onClick={handleClick}>Sign In</button>
        </div>
      );
    }`;
    const { code } = transform("test.tsx", src);
    // Should be wrapped in {} because it's a direct child following a comment (})
    expect(code).toContain(
      '{((__el) => (registerEvent(__el, "click", handleClick), __el))(<button >Sign In</button>)}',
    );
  });
});
