import { describe, expect, it } from "bun:test";

import { SYNTHETIC_EVENT_NAMES, transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD Item 2 & general: Compiler routing for synthetic events
// ---------------------------------------------------------------------------

describe("compiler synthetic event routing", () => {
  it("SYNTHETIC_EVENT_NAMES contains all expected synthetic events", () => {
    expect(SYNTHETIC_EVENT_NAMES.get("valuechange")).toBe("registerValueChange");
    expect(SYNTHETIC_EVENT_NAMES.get("debouncedchange")).toBe("registerDebouncedChange");
    expect(SYNTHETIC_EVENT_NAMES.get("clickoutside")).toBe("registerClickOutside");
    expect(SYNTHETIC_EVENT_NAMES.get("visible")).toBe("registerVisible");
    expect(SYNTHETIC_EVENT_NAMES.get("hidden")).toBe("registerHidden");
    expect(SYNTHETIC_EVENT_NAMES.get("resize")).toBe("registerResize");
    expect(SYNTHETIC_EVENT_NAMES.get("focuswithin")).toBe("registerFocusWithin");
    expect(SYNTHETIC_EVENT_NAMES.get("blurwithin")).toBe("registerBlurWithin");
  });

  it("onValueChange emits registerValueChange call", () => {
    const src = `function Foo() { return <input onValueChange={handler} />; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain("registerValueChange(__el, handler)");
    expect(hasEventRouting).toBe(true);
  });

  it("onClickOutside emits registerClickOutside call", () => {
    const src = `function Foo() { return <div onClickOutside={handleClose} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerClickOutside(__el, handleClose)");
  });

  it("onVisible emits registerVisible call", () => {
    const src = `function Foo() { return <img onVisible={lazyLoad} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerVisible(__el, lazyLoad)");
  });

  it("onHidden emits registerHidden call", () => {
    const src = `function Foo() { return <video onHidden={pauseVideo} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerHidden(__el, pauseVideo)");
  });

  it("onResize emits registerResize call", () => {
    const src = `function Foo() { return <div onResize={handleResize} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerResize(__el, handleResize)");
  });

  it("onFocusWithin emits registerFocusWithin call", () => {
    const src = `function Foo() { return <form onFocusWithin={highlight} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerFocusWithin(__el, highlight)");
  });

  it("onBlurWithin emits registerBlurWithin call", () => {
    const src = `function Foo() { return <form onBlurWithin={unhighlight} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerBlurWithin(__el, unhighlight)");
  });

  it("onDebouncedChange modifier syntax emits registerDebouncedChange with delay", () => {
    const src = `function Foo() { return <input onDebouncedChange={handler} />; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain("registerDebouncedChange(__el, handler), __el)");
    expect(hasEventRouting).toBe(true);
  });

  it("onDebouncedChange:500 uses different delay value from modifier", () => {
    const src = `function Foo() { return <input onDebouncedChange={[handler, 500]} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerDebouncedChange(__el, [handler, 500]), __el)");
  });

  it("synthetic event props are removed from JSX attributes in output", () => {
    const src = `function Foo() { return <input onValueChange={fn} type="text" />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("onValueChange={fn}");
    expect(code).toContain('type="text"');
  });

  it("mix of synthetic and lifecycle events on same element route correctly", () => {
    const src = `function Foo() { return <div onMount={init} onClickOutside={close}>hi</div>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerLifecycle(__el, "mount", init)');
    expect(code).toContain("registerClickOutside(__el, close)");
  });

  it("mix of synthetic and regular DOM events route correctly", () => {
    const src = `function Foo() { return <input onValueChange={onChange} onClick={onClick} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerValueChange(__el, onChange)");
    expect(code).toContain('registerEvent(__el, "click", onClick)');
  });

  it("non-synthetic events still route to registerEvent", () => {
    const src = `function Foo() { return <button onClick={fn}>go</button>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('registerEvent(__el, "click", fn)');
    expect(code).not.toContain("registerValueChange");
    expect(code).not.toContain("registerClickOutside");
  });
});
