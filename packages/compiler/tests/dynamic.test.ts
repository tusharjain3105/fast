import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-101 Task 1: <Dynamic> children and fallback become thunks
// ---------------------------------------------------------------------------
describe("transform() — <Dynamic> thunking", () => {
  it("wraps children in a fragment thunk so the PPR shell never builds them", () => {
    const src = `function P() { return <Dynamic fallback={<p>x</p>}><Reviews /></Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("{() => <><Reviews /></>}</Dynamic>");
  });

  it("wraps an element fallback in a thunk", () => {
    const src = `function P() { return <Dynamic fallback={<p>Loading</p>}><Reviews /></Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => (<p>Loading</p>)}");
  });

  it("wraps a fragment fallback in a thunk", () => {
    const src = `function P() { return <Dynamic fallback={<><p>a</p><p>b</p></>}><Reviews /></Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => (<><p>a</p><p>b</p></>)}");
  });

  it("leaves an identifier fallback as written", () => {
    const src = `function P() { return <Dynamic fallback={spinner}><Reviews /></Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={spinner}");
  });

  it("leaves a call fallback as written", () => {
    const src = `function P() { return <Dynamic fallback={mk("x")}><Reviews /></Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('fallback={mk("x")}');
  });

  it("leaves a function fallback as written", () => {
    const src = `function P() { return <Dynamic fallback={() => <p>f</p>}><Reviews /></Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => <p>f</p>}");
  });

  it("never compute-wraps the fallback", () => {
    const src = `
      const count = state(0);
      function P() { return <Dynamic fallback={<p>{count.value}</p>}><Reviews /></Dynamic>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("fallback={compute(");
    expect(code).toContain("fallback={() => (<p>{compute(() => count.value)}</p>)}");
  });

  it("does not double-wrap a function child", () => {
    const src = `function P() { return <Dynamic fallback={<p>f</p>}>{() => <A />}</Dynamic>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => (<p>f</p>)}>{() => <A />}</Dynamic>");
  });
});
