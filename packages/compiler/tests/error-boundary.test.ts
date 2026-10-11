import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-95 Task 1: <ErrorBoundary> children and fallback become thunks
// ---------------------------------------------------------------------------
describe("transform() — <ErrorBoundary> thunking", () => {
  it("wraps children in a fragment thunk so they build inside the boundary", () => {
    const src = `function P() { return <ErrorBoundary fallback={<p>x</p>}><Risky /></ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("{() => <><Risky /></>}</ErrorBoundary>");
  });

  it("wraps an element fallback in a thunk", () => {
    const src = `function P() { return <ErrorBoundary fallback={<p>Oops</p>}><Risky /></ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => (<p>Oops</p>)}");
  });

  it("leaves a function fallback as is, so it still receives the error", () => {
    const src = `function P() { return <ErrorBoundary fallback={(err) => <p>{err.message}</p>}><Risky /></ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={(err) => <p>{err.message}</p>}");
  });

  it("never compute-wraps the fallback, even when it reads .value", () => {
    const src = `
      const count = state(0);
      function P() {
        return <ErrorBoundary fallback={(err) => <p>{count.value}</p>}><Risky /></ErrorBoundary>;
      }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("fallback={compute(");
    expect(code).toContain("fallback={(err) => <p>{compute(() => count.value)}</p>}");
  });

  it("keeps reactive text inside the children reactive", () => {
    const src = `
      const count = state(0);
      function P() {
        return <ErrorBoundary fallback={<p>x</p>}><span>{count.value}</span></ErrorBoundary>;
      }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("{() => <><span>{compute(() => count.value)}</span></>}");
  });

  it("wraps a fragment fallback in a thunk", () => {
    const src = `function P() { return <ErrorBoundary fallback={<><p>a</p><p>b</p></>}><Risky /></ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => (<><p>a</p><p>b</p></>)}");
  });

  it("leaves an identifier fallback as is, since it may already be (err) => Node", () => {
    const src = `function P() { return <ErrorBoundary fallback={renderErr}><Risky /></ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={renderErr}");
  });

  it("leaves a call fallback as is, since it may return (err) => Node", () => {
    const src = `function P() { return <ErrorBoundary fallback={mk("x")}><Risky /></ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('fallback={mk("x")}');
  });

  it("does not double-wrap a function child", () => {
    const src = `function P() { return <ErrorBoundary fallback={<p>f</p>}>{() => <A />}</ErrorBoundary>; }`;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("fallback={() => (<p>f</p>)}>{() => <A />}</ErrorBoundary>");
  });

  it("does not double-wrap a function child set on its own lines", () => {
    const src = `function P() {
      return (
        <ErrorBoundary fallback={<p>f</p>}>
          {function () { return <A />; }}
        </ErrorBoundary>
      );
    }`;
    const { code } = transform("test.tsx", src);
    expect(code).not.toContain("{() => <>");
  });
});
