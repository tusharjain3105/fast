import { describe, expect, it } from "bun:test";

import {
  contextFor,
  FRAME_TEXT_MAX,
  frameOrigin,
  liveCommand,
  parseFrameMessage,
} from "../src/studio/ui/workbench/frame-message";

// ---------------------------------------------------------------------------
// Security review item 5: what the app frame may tell Studio
// ---------------------------------------------------------------------------

describe("frame-message: parseFrameMessage", () => {
  it("reads a location, a pick and Cmd J", () => {
    expect(parseFrameMessage({ source: "fast-app", type: "location", path: "/a?b=1" })).toEqual({
      type: "location",
      path: "/a?b=1",
    });
    expect(
      parseFrameMessage({
        source: "fast-app",
        type: "pick",
        element: {
          tag: "h1",
          id: "title",
          classes: ["big"],
          text: "Hi",
          selector: "main > h1#title",
        },
      }),
    ).toEqual({
      type: "pick",
      element: {
        tag: "h1",
        id: "title",
        classes: ["big"],
        text: "Hi",
        selector: "main > h1#title",
      },
    });
    expect(parseFrameMessage({ source: "fast-app", type: "key", key: "mod+j" })).toEqual({
      type: "key",
    });
  });

  it("ignores anything else: other sources, unknown types, wrong field types", () => {
    for (const data of [
      null,
      "fast-app",
      42,
      { type: "pick" },
      { source: "other", type: "location", path: "/" },
      { source: "fast-app", type: "eval", code: "x" },
      { source: "fast-app", type: "location", path: 42 },
      { source: "fast-app", type: "location", path: "javascript:alert(1)" },
      { source: "fast-app", type: "location", path: "//evil.example/x" },
      { source: "fast-app", type: "pick", element: "h1" },
      { source: "fast-app", type: "pick", element: { tag: "<script>", text: "", selector: "" } },
      { source: "fast-app", type: "pick", element: { tag: "h1", text: 5, selector: "" } },
      { source: "fast-app", type: "key", key: "mod+k" },
    ]) {
      expect(parseFrameMessage(data)).toBeNull();
    }
  });

  it("clamps what a page can make Studio show or send", () => {
    const long = "x".repeat(10_000);
    const parsed = parseFrameMessage({
      source: "fast-app",
      type: "pick",
      element: {
        tag: "div",
        id: long,
        classes: Array.from({ length: 50 }, () => long),
        text: long,
        selector: long,
      },
    });
    if (parsed?.type !== "pick") throw new Error("expected a pick");
    expect(parsed.element.text.length).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.element.selector.length).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.element.id?.length ?? 0).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.element.classes.length).toBeLessThanOrEqual(8);
    const path = parseFrameMessage({ source: "fast-app", type: "location", path: `/${long}` });
    expect(path?.type === "location" && path.path.length <= 2048).toBe(true);
  });
});

describe("frame-message: frameOrigin and contextFor", () => {
  it("frames the app on the other loopback name, so Studio's cookie never reaches it", () => {
    expect(frameOrigin("http://127.0.0.1:3000", "127.0.0.1")).toBe("http://localhost:3000");
    expect(frameOrigin("http://127.0.0.1:3000", "localhost")).toBe("http://127.0.0.1:3000");
  });

  it("the context sent to Claude is exactly what the card shows, from clamped fields", () => {
    const text = contextFor(
      { tag: "h1", id: "title", classes: [], text: "Vaultline", selector: "main > h1#title" },
      "/listings",
      "routes/listings/index.tsx",
    );
    expect(text).toBe(
      'The user selected an element on /listings in the running app: <h1> main > h1#title, text "Vaultline". The page\'s route file is routes/listings/index.tsx.',
    );
  });
});

// ---------------------------------------------------------------------------
// PRD-85 Task 2: what Studio may tell the app frame
// ---------------------------------------------------------------------------

describe("frame-message: liveCommand", () => {
  it("builds highlight and select in the shape the frame accepts", () => {
    expect(liveCommand("highlight", { src: "routes/index.tsx:4" })).toEqual({
      type: "highlight",
      target: { src: "routes/index.tsx:4" },
    });
    expect(liveCommand("select", { component: "routes/index.tsx#Home" })).toEqual({
      type: "select",
      target: { component: "routes/index.tsx#Home" },
    });
    expect(liveCommand("highlight", null)).toEqual({ type: "highlight", target: null });
  });

  it("refuses a target the frame would drop", () => {
    expect(liveCommand("highlight", {})).toBeNull();
    expect(liveCommand("select", { src: "x".repeat(400) })).toBeNull();
    expect(liveCommand("select", { src: "a\u0000b" })).toBeNull();
  });
});
