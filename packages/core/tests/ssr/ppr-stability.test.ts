import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR, h } from "@fast/core";

import {
  _pprHolesCaptureMode,
  _pprShellMode,
  _resetDynamicIds,
  Dynamic,
} from "../../src/dom/dynamic";
import { patchDynamicHoles, renderPPRHoles, renderPPRShell } from "../../src/ssr/ppr";
import { renderToString } from "../../src/ssr/render";

// PRD-38 — PPR stability/correctness hardening. Tests only; no source changes.
// These pin the *actual* behaviour of renderPPRShell/renderPPRHoles/Dynamic and
// document the known limitations (concurrency flags, eager-eval nesting).

beforeEach(() => {
  _setSSR(false);
  _resetDynamicIds();
});
afterEach(() => _setSSR(true));

// ---------------------------------------------------------------------------
// Task 1: concurrent render isolation
// ---------------------------------------------------------------------------
describe("PPR — concurrent render isolation", () => {
  const oneHole = () =>
    h(
      "div",
      null,
      h(
        Dynamic,
        { fallback: h("span", null, "Skeleton") as Node },
        h("p", null, "Real") as Node,
      ) as Node,
    ) as Node;

  it("each concurrent renderPPRShell assigns ids from zero (same-mode is safe)", async () => {
    // Two concurrent shells share the same mode flag, so they don't corrupt each
    // other; the per-call _resetDynamicIds() gives each its own d0.
    const [a, b] = await Promise.all([renderPPRShell(oneHole), renderPPRShell(oneHole)]);
    expect(a).toContain('data-dynamic-id="d0"');
    expect(b).toContain('data-dynamic-id="d0"');
  });

  // KNOWN LIMITATION (documented, not fixed — this is a tests-only PRD):
  // _pprShellMode / _pprHolesCaptureMode are plain module-level booleans with no
  // depth-counter guard (unlike renderToString's _renderDepth). Running a shell
  // render and a holes render CONCURRENTLY cross-contaminates: the shell's mode
  // flag suppresses the holes markers, so the holes Map comes back empty. The
  // supported contract is SEQUENTIAL use, verified below. A real fix (scoping the
  // flags via AsyncLocalStorage or a depth guard) is a source change and belongs
  // in a follow-up PRD.
  it("concurrent shell + holes cross-contaminate (limitation)", async () => {
    const [shell, holes] = await Promise.all([renderPPRShell(oneHole), renderPPRHoles(oneHole)]);
    expect(shell).toContain("Skeleton");
    // Contamination: the concurrently-run holes capture is corrupted (empty map).
    expect(holes.size).toBe(0);
  });

  it("sequential shell + holes are correct and deterministic", async () => {
    const shell = await renderPPRShell(oneHole);
    const holes = await renderPPRHoles(oneHole);
    expect(shell).toContain("Skeleton");
    expect(shell).not.toContain("Real");
    expect([...holes.values()].join("")).toContain("Real");
    // Re-running the shell still starts from d0 — no leak between sequential calls.
    const shell2 = await renderPPRShell(oneHole);
    expect(shell2).toContain('data-dynamic-id="d0"');
  });
});

// ---------------------------------------------------------------------------
// Task 2: nested <Dynamic> holes
// ---------------------------------------------------------------------------
// NOTE: With eager h() evaluation, children are evaluated before the parent
// Dynamic runs, so the INNER Dynamic executes first (lower id) and — in shell
// mode — is discarded because the parent renders only its fallback. True nested
// PPR (outer d0 / inner d1, both fallbacks visible) would require lazy children,
// a source change out of scope for this tests-only PRD. These tests pin the
// current behaviour so a future lazy-children change is a deliberate decision.
describe("PPR — nested Dynamic (eager-eval behaviour)", () => {
  const nested = () =>
    h(
      "div",
      null,
      h(
        Dynamic,
        { fallback: h("span", null, "OuterSkeleton") as Node },
        h(
          Dynamic,
          { fallback: h("span", null, "InnerSkeleton") as Node },
          h("p", null, "RealContent") as Node,
        ) as Node,
      ) as Node,
    ) as Node;

  it("shell renders only the outer fallback; the inner hole is discarded", async () => {
    const shell = await renderPPRShell(nested);
    expect(shell).toContain("OuterSkeleton");
    expect(shell).not.toContain("InnerSkeleton");
    expect(shell).not.toContain("RealContent");
    // Inner evaluates first (d0) but is dropped; the surviving outer hole is d1.
    expect(shell).toContain('data-dynamic-id="d1"');
    expect(shell).not.toContain('data-dynamic-id="d0"');
  });

  it("holes capture nests the inner markers inside the outer hole", async () => {
    const holes = await renderPPRHoles(nested);
    expect([...holes.keys()]).toEqual(["d1"]);
    expect(holes.get("d1")).toContain("RealContent");
    expect(holes.get("d1")).toContain("dynamic-hole:d0");
  });
});

// ---------------------------------------------------------------------------
// Task 3: edge cases — missing props
// ---------------------------------------------------------------------------
describe("PPR — Dynamic edge cases", () => {
  it("shell with no fallback → marker with empty inner, no crash", async () => {
    const shell = await renderPPRShell(() => h(Dynamic, null, h("p", null, "X") as Node) as Node);
    expect(shell).toContain('data-dynamic-id="d0"></div>');
  });

  it("holes with no children → empty-string entry, no crash", async () => {
    const holes = await renderPPRHoles(
      () => h(Dynamic, { fallback: h("span", null, "F") as Node }) as Node,
    );
    expect(holes.get("d0")).toBe("");
  });

  it("neither prop → structurally valid output, no throw", async () => {
    const shell = await renderPPRShell(() => h(Dynamic, null) as Node);
    expect(shell).toContain("data-dynamic-id=");
    _resetDynamicIds();
    const holes = await renderPPRHoles(() => h(Dynamic, null) as Node);
    expect(holes.get("d0")).toBe("");
  });

  it("DOM mode with no children → returns a DocumentFragment", () => {
    const node = Dynamic({ children: undefined });
    expect(node).toBeInstanceOf(DocumentFragment);
  });

  it("DOM mode with a children node → returns the node directly", () => {
    const child = h("p", null, "C") as Node;
    expect(Dynamic({ children: child })).toBe(child);
  });
});

// ---------------------------------------------------------------------------
// Task 4: multi-hole deterministic id consistency
// ---------------------------------------------------------------------------
describe("PPR — multi-hole id determinism", () => {
  const three = () =>
    h(
      "div",
      null,
      h(Dynamic, { fallback: h("span", null, "A") as Node }, h("p", null, "a") as Node) as Node,
      h("hr", null) as Node,
      h(Dynamic, { fallback: h("span", null, "B") as Node }, h("p", null, "b") as Node) as Node,
      h(Dynamic, { fallback: h("span", null, "C") as Node }, h("p", null, "c") as Node) as Node,
    ) as Node;

  it("three sibling holes get d0/d1/d2 in the shell", async () => {
    const shell = await renderPPRShell(three);
    expect(shell).toContain('data-dynamic-id="d0"');
    expect(shell).toContain('data-dynamic-id="d1"');
    expect(shell).toContain('data-dynamic-id="d2"');
  });

  it("holes-first then shell yields the same three ids", async () => {
    _resetDynamicIds();
    const holes = await renderPPRHoles(three);
    _resetDynamicIds();
    const shell = await renderPPRShell(three);
    expect([...holes.keys()].sort()).toEqual(["d0", "d1", "d2"]);
    for (const id of ["d0", "d1", "d2"]) expect(shell).toContain(`data-dynamic-id="${id}"`);
  });

  it("patchDynamicHoles fills all three and leaves static content intact", async () => {
    const shell = await renderPPRShell(three);
    _resetDynamicIds();
    const holes = await renderPPRHoles(three);
    const root = document.createElement("div");
    root.innerHTML = shell;
    patchDynamicHoles(root, holes);
    const text = root.textContent ?? "";
    expect(text).toContain("a");
    expect(text).toContain("b");
    expect(text).toContain("c");
    // Static content outside holes survives.
    expect(root.querySelector("hr")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 5: state-leak prevention
// ---------------------------------------------------------------------------
describe("PPR — state-leak prevention", () => {
  it("shell mode resets to false after a throwing renderPPRShell", async () => {
    await expect(
      renderPPRShell(() => {
        throw new Error("boom");
      }),
    ).rejects.toThrow();
    expect(_pprShellMode).toBe(false);
  });

  it("holes capture mode resets to false after a throwing renderPPRHoles", async () => {
    await expect(
      renderPPRHoles(() => {
        throw new Error("boom");
      }),
    ).rejects.toThrow();
    expect(_pprHolesCaptureMode).toBe(false);
  });

  it("a plain renderToString after PPR shows no state bleed", async () => {
    await renderPPRShell(
      () =>
        h(Dynamic, { fallback: h("span", null, "F") as Node }, h("p", null, "C") as Node) as Node,
    );
    const plain = await renderToString(
      () =>
        h(Dynamic, { fallback: h("span", null, "F") as Node }, h("p", null, "C") as Node) as Node,
    );
    expect(plain).not.toContain("data-dynamic-id");
    expect(plain).toContain("C");
    expect(plain).not.toContain("F");
  });
});
