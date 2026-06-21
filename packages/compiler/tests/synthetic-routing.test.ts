import { describe, expect, it } from "bun:test";

import { SYNTHETIC_EVENT_NAMES, transform } from "../src/index";

// ---------------------------------------------------------------------------
// Synthetic event routing.
//
// Plain synthetic handlers (onValueChange={fn}, onClickOutside={fn}, …) are left
// as JSX props — h() routes them to the right register* function at runtime
// (SSR-tag / hydration-collect / CSR-attach). Only events carrying a MODIFIER
// (onDebouncedChange:500) or an array config ({[fn, 500]}) are extracted, since
// h() can't recover those extra args from a plain prop.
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

  it("plain onValueChange is left as a prop (h routes it at runtime)", () => {
    const src = `function Foo() { return <input onValueChange={handler} />; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain("onValueChange={handler}");
    expect(code).not.toContain("registerValueChange(__el");
    expect(hasEventRouting).toBe(false);
  });

  it("plain onClickOutside is left as a prop", () => {
    const src = `function Foo() { return <div onClickOutside={handleClose} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("onClickOutside={handleClose}");
    expect(code).not.toContain("registerClickOutside(__el");
  });

  it("array-config onDebouncedChange IS extracted with its tuple", () => {
    const src = `function Foo() { return <input onDebouncedChange={[handler, 500]} />; }`;
    const { code, hasEventRouting } = transform("test.tsx", src);
    expect(code).toContain("registerDebouncedChange(__el, [handler, 500])");
    expect(hasEventRouting).toBe(true);
  });

  it("modifier-syntax onDebouncedChange:500 IS extracted with delay arg", () => {
    const src = `function Foo() { return <input onDebouncedChange:500={handler} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("registerDebouncedChange(__el, handler, 500)");
  });

  it("mix of plain synthetic and plain DOM event both stay as props", () => {
    const src = `function Foo() { return <input onValueChange={onChange} onClick={onClick} />; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("onValueChange={onChange}");
    expect(code).toContain("onClick={onClick}");
    expect(code).not.toContain("registerValueChange(__el");
    expect(code).not.toContain("registerEvent(__el");
  });
});
