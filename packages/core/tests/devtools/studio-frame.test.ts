// PRD-85 FR2 (2026-11-19 decision): under `fast studio`, highlight and select reach the framed
// app over postMessage, accepted only from Studio's origins and only in the bridge's shape.

import { useDom } from "../setup/dom";

useDom();

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { _resetLiveMarks } from "../../src/devtools/highlight";
import { startStudioFrame } from "../../src/devtools/studio-frame";

const STUDIO = "http://127.0.0.1:4700";
const posted: unknown[] = [];
let stopFrame: () => void = () => {};
// Held directly: the DOM globals are already detached when this file's afterAll runs.
const win = window;
const parentDescriptor = Object.getOwnPropertyDescriptor(win, "parent");

function deliver(data: unknown, origin: string): void {
  window.dispatchEvent(new MessageEvent("message", { data, origin }));
}

function paragraph(): HTMLElement {
  return document.querySelector("p") as HTMLElement;
}

beforeAll(() => {
  Object.defineProperty(window, "parent", {
    configurable: true,
    value: { postMessage: (message: unknown) => posted.push(message) },
  });
});

afterAll(() => {
  if (parentDescriptor !== undefined) Object.defineProperty(win, "parent", parentDescriptor);
  else Reflect.deleteProperty(win, "parent");
});

// Started and stopped per test: the DOM globals are gone by the time afterAll runs, and a
// helper left running would post to the next test file's window.
beforeEach(() => {
  stopFrame = startStudioFrame([STUDIO]);
  _resetLiveMarks();
  document.body.innerHTML =
    '<section data-fast-c="routes/index.tsx#Home"><p data-fast-src="routes/index.tsx:7">hi</p></section>';
});

afterEach(() => stopFrame());

// ---------------------------------------------------------------------------
// Task 2: highlight and select over the studio-frame channel
// ---------------------------------------------------------------------------

describe("startStudioFrame(): highlight and select", () => {
  it("marks the element a highlight from Studio's origin names, and clears it with null", () => {
    deliver({ type: "highlight", target: { src: "routes/index.tsx:7" } }, STUDIO);
    expect(paragraph().style.outline).not.toBe("");
    deliver({ type: "highlight", target: null }, STUDIO);
    expect(paragraph().style.outline).toBe("");
  });

  it("selects by component id", () => {
    deliver({ type: "select", target: { component: "routes/index.tsx#Home" } }, STUDIO);
    expect((document.querySelector("section") as HTMLElement).style.outline).not.toBe("");
  });

  it("ignores another origin and a malformed shape", () => {
    deliver({ type: "highlight", target: { src: "routes/index.tsx:7" } }, "http://evil.test");
    deliver({ type: "highlight", target: { src: ["routes/index.tsx:7"] } }, STUDIO);
    deliver({ type: "highlight", target: { src: "x".repeat(400) } }, STUDIO);
    expect(paragraph().style.outline).toBe("");
  });
});
