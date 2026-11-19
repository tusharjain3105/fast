// PRD-85: the live recorder and `fast studio`'s frame helper both watch history. Whatever order
// they start and stop in, stopping both leaves the browser's own pushState and replaceState.

import { useDom } from "../setup/dom";

useDom();

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { createLiveRecorder } from "../../src/devtools/live";
import { startStudioFrame } from "../../src/devtools/studio-frame";
import { _resetDevtools } from "../../src/reactivity/devtools-hooks";

const STUDIO = "http://127.0.0.1:4700";
const posted: { type?: string; path?: string }[] = [];
// Held directly: the DOM globals are already detached when this file's afterAll runs.
const win = window;
const parentDescriptor = Object.getOwnPropertyDescriptor(win, "parent");
const nativePush = history.pushState;
const nativeReplace = history.replaceState;

function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(next: string): void } }).happyDOM.setURL(url);
}

function recorder(): { stop: () => void; frames: (() => void)[] } {
  const frames: (() => void)[] = [];
  const live = createLiveRecorder({ send: () => {}, scheduleFrame: (cb) => frames.push(cb) });
  return { stop: () => live.stop(), frames };
}

function expectNative(): void {
  expect(history.pushState).toBe(nativePush);
  expect(history.replaceState).toBe(nativeReplace);
}

beforeAll(() => {
  Object.defineProperty(window, "parent", {
    configurable: true,
    value: { postMessage: (message: { type?: string; path?: string }) => posted.push(message) },
  });
});

afterAll(() => {
  if (parentDescriptor !== undefined) Object.defineProperty(win, "parent", parentDescriptor);
  else Reflect.deleteProperty(win, "parent");
});

beforeEach(() => {
  setUrl("http://localhost/");
  posted.length = 0;
  _resetDevtools();
});

// ---------------------------------------------------------------------------
// Task 2: history wrappers come off again
// ---------------------------------------------------------------------------

describe("history watch: teardown", () => {
  it("the recorder's stop() puts pushState and replaceState back", () => {
    const live = recorder();
    expect(history.pushState).not.toBe(nativePush);
    live.stop();
    expectNative();
  });

  it("the frame helper's stop puts them back", () => {
    const stop = startStudioFrame([STUDIO]);
    expect(history.replaceState).not.toBe(nativeReplace);
    stop();
    expectNative();
  });

  it("frame first, recorder second, recorder stopped first: native at the end, frame still hears", async () => {
    const stopFrame = startStudioFrame([STUDIO]);
    const live = recorder();
    live.stop();
    history.pushState(null, "", "/after-recorder");
    await Bun.sleep(0);
    expect(posted.some((m) => m.type === "location" && m.path === "/after-recorder")).toBe(true);
    stopFrame();
    expectNative();
  });

  it("recorder first, frame second, frame stopped first: native at the end", async () => {
    const live = recorder();
    const stopFrame = startStudioFrame([STUDIO]);
    stopFrame();
    posted.length = 0;
    history.pushState(null, "", "/after-frame");
    await Bun.sleep(0);
    expect(posted).toEqual([]);
    expect(live.frames.length).toBeGreaterThan(0);
    live.stop();
    expectNative();
  });
});
