import { describe, expect, it } from "bun:test";

import { compute, renderToString, state } from "@fast/core";

import { isReactive, type MaybeReactive, read, readOr } from "../pages/_ui/reactive";
import { RiffCard } from "../pages/_ui/riff-card";
import type { ReactionKindView, RiffView } from "../pages/_ui/types";

/**
 * The Fast compiler rewrites every non-literal JSX attribute to
 * `compute(() => expr)`, so a component receives a signal where the call site
 * appears to pass a value. `For` and `Show` unwrap this internally, but the
 * helpers that do it are private to @fast/core, so components here have to.
 *
 * Getting this wrong is silent: `props.rows.length` on a signal is `undefined`,
 * `undefined > 0` is false, and the component renders its empty state with no
 * error anywhere. That is exactly how the home feed shipped blank.
 */

const KINDS: ReactionKindView[] = [
  { kind: "like", label: "Like", emoji: "👍", weight: 1 },
  { kind: "meh", label: "Meh", emoji: "😐", weight: 0.15 },
];

function riff(over: Partial<RiffView> = {}): RiffView {
  return {
    id: 1,
    authorId: 1,
    authorHandle: "ada",
    authorDisplayName: "Ada Okonkwo",
    body: "a riff about #rust",
    parentId: null,
    quotedId: null,
    createdAt: new Date().toISOString(),
    editedAt: null,
    deletedAt: null,
    hashtags: ["rust"],
    reactions: { like: 3 },
    viewerReaction: null,
    replyCount: 1,
    quoteCount: 0,
    quoted: null,
    ...over,
  };
}

describe("read", () => {
  it("passes a plain value straight through", () => {
    expect(read(5)).toBe(5);
    expect(read("x")).toBe("x");
    expect(read(null)).toBeNull();
  });

  it("unwraps a compute", () => {
    expect(read(compute(() => 7))).toBe(7);
  });

  it("unwraps a state", () => {
    expect(read(state("hello"))).toBe("hello");
  });

  it("does not mistake a plain object with a value key for a signal", () => {
    // A form payload like `{ value: "x" }` is data, not a signal. Unwrapping it
    // would silently replace the object with its field.
    // Cast because the type correctly rejects this shape; the point of the
    // test is what `read` does at runtime when one slips through anyway.
    const payload = { value: "x" };
    expect(read(payload as unknown as MaybeReactive<string>)).toBe(payload as unknown as string);
    expect(isReactive(payload)).toBe(false);
  });

  it("treats an array as a plain value", () => {
    const rows = [1, 2, 3];
    expect(read(rows)).toBe(rows);
  });
});

describe("readOr", () => {
  it("falls back when the prop was never passed", () => {
    expect(readOr(undefined, "fallback")).toBe("fallback");
  });

  it("falls back when a compute resolves to undefined", () => {
    // An optional prop still arrives wrapped, so the undefined is inside the
    // signal rather than in place of it.
    expect(
      readOr(
        compute<string | undefined>(() => undefined),
        "fallback",
      ),
    ).toBe("fallback");
  });

  it("prefers the resolved value over the fallback", () => {
    expect(
      readOr(
        compute(() => "real"),
        "fallback",
      ),
    ).toBe("real");
  });

  it("keeps a falsy value rather than falling back to the default", () => {
    expect(
      readOr(
        compute(() => false),
        true,
      ),
    ).toBe(false);
    expect(
      readOr(
        compute(() => 0),
        9,
      ),
    ).toBe(0);
    expect(
      readOr(
        compute(() => ""),
        "x",
      ),
    ).toBe("");
  });
});

describe("RiffCard with compiler-wrapped props", () => {
  it("renders the body when every prop arrives as a compute", async () => {
    const html = await renderToString(() =>
      RiffCard({
        riff: compute(() => riff()),
        kinds: compute(() => KINDS),
        now: compute(() => Date.now()),
        showScore: compute(() => false),
      }),
    );
    expect(html).toContain("a riff about #rust");
    expect(html).toContain("Ada Okonkwo");
  });

  it("renders the same output for plain props", async () => {
    // Direct calls (the thread page renders a card without JSX) pass raw
    // values, so both shapes have to work.
    const wrapped = await renderToString(() =>
      RiffCard({ riff: compute(() => riff()), kinds: compute(() => KINDS), now: 0 }),
    );
    const plain = await renderToString(() => RiffCard({ riff: riff(), kinds: KINDS, now: 0 }));
    expect(plain).toContain("a riff about #rust");
    expect(wrapped.replace(/e\d+/g, "")).toBe(plain.replace(/e\d+/g, ""));
  });

  it("renders a reaction chip per kind", async () => {
    const html = await renderToString(() =>
      RiffCard({ riff: compute(() => riff()), kinds: compute(() => KINDS), now: 0 }),
    );
    expect(html).toContain('data-testid="react-like"');
    expect(html).toContain('data-testid="react-meh"');
  });

  it("shows the tombstone rather than the body for a deleted riff", async () => {
    const html = await renderToString(() =>
      RiffCard({
        riff: compute(() => riff({ deletedAt: "2026-09-01T00:00:00.000Z", body: "" })),
        kinds: compute(() => KINDS),
        now: 0,
      }),
    );
    expect(html).toContain("This riff was removed");
  });

  it("renders the score only when asked", async () => {
    const withScore = await renderToString(() =>
      RiffCard({
        riff: compute(() => riff({ score: 0.1234 })),
        kinds: compute(() => KINDS),
        now: 0,
        showScore: compute(() => true),
      }),
    );
    const without = await renderToString(() =>
      RiffCard({
        riff: compute(() => riff({ score: 0.1234 })),
        kinds: compute(() => KINDS),
        now: 0,
      }),
    );
    expect(withScore).toContain('data-testid="riff-score"');
    expect(without).not.toContain('data-testid="riff-score"');
  });
});
