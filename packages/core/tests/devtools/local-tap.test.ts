// PRD-85 FR3: the in-page tap between the bridge and the mini studio. A failed server call is
// noted at once; the mini studio then claims only that call's own rejection from the overlay.

import { afterEach, describe, expect, it } from "bun:test";

import { clampText } from "../../src/devtools/live";
import {
  _noteServerFailure,
  _resetLocalTap,
  claimServerRejection,
} from "../../src/devtools/local-tap";

const nativeNow = Date.now;

afterEach(() => {
  Date.now = nativeNow;
  _resetLocalTap();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await Bun.sleep(0);
}

function neverGiveBack(): (reason: Error) => void {
  return () => {
    throw new Error("handed back a rejection that was the failed call's");
  };
}

// ---------------------------------------------------------------------------
// Task 3: only the failed call's own rejection
// ---------------------------------------------------------------------------

describe("claimServerRejection(): tied to the failed call", () => {
  it("claims the rejection the rpc client throws for it, once", async () => {
    _noteServerFailure(Promise.resolve("the riff table is on fire"));
    await settle();
    expect(claimServerRejection(new Error("the riff table is on fire"), neverGiveBack())).toBe(
      true,
    );
    expect(claimServerRejection(new Error("the riff table is on fire"), neverGiveBack())).toBe(
      false,
    );
  });

  it("leaves any other error to the overlay", async () => {
    _noteServerFailure(Promise.resolve("the riff table is on fire"));
    await settle();
    expect(claimServerRejection(new Error("undefined is not a function"), neverGiveBack())).toBe(
      false,
    );
    expect(claimServerRejection("not an error", neverGiveBack())).toBe(false);
    // Still there for its own rejection.
    expect(claimServerRejection(new Error("the riff table is on fire"), neverGiveBack())).toBe(
      true,
    );
  });

  it("with no message in the body, claims the client's own 'Server call failed'", async () => {
    _noteServerFailure(Promise.resolve(null));
    await settle();
    expect(claimServerRejection(new Error("other"), neverGiveBack())).toBe(false);
    expect(claimServerRejection(new Error("Server call failed (500)"), neverGiveBack())).toBe(true);
  });

  it("before the body is read: holds the rejection, and hands it back if it was not the call's", async () => {
    let answer: (message: string | null) => void = () => {};
    _noteServerFailure(new Promise((done) => (answer = done)));
    const handedBack: Error[] = [];
    const stray = new Error("undefined is not a function");
    expect(claimServerRejection(stray, (reason) => handedBack.push(reason))).toBe(true);
    answer("the riff table is on fire");
    await settle();
    expect(handedBack).toEqual([stray]);
  });

  it("before the body is read: keeps the call's own rejection", async () => {
    let answer: (message: string | null) => void = () => {};
    _noteServerFailure(new Promise((done) => (answer = done)));
    expect(claimServerRejection(new Error("boom"), neverGiveBack())).toBe(true);
    answer("boom");
    await settle();
  });

  it("a long server message: the bridge clamps it, and the full rejection still matches", async () => {
    const full = `the riff table is on fire: ${"x".repeat(600)}`;
    _noteServerFailure(Promise.resolve(clampText(full)));
    await settle();
    expect(
      claimServerRejection(
        new Error(`the riff table is cold: ${"x".repeat(600)}`),
        neverGiveBack(),
      ),
    ).toBe(false);
    expect(claimServerRejection(new Error(full), neverGiveBack())).toBe(true);
  });

  it("a long server message before the body is read: keeps the call's own rejection", async () => {
    const full = "y".repeat(400);
    let answer: (message: string | null) => void = () => {};
    _noteServerFailure(new Promise((done) => (answer = done)));
    expect(claimServerRejection(new Error(full), neverGiveBack())).toBe(true);
    answer(clampText(full));
    await settle();
  });

  it("forgets a failure after a few seconds", async () => {
    let now = 1_000_000;
    Date.now = () => now;
    _noteServerFailure(Promise.resolve("boom"));
    await settle();
    now += 10_000;
    expect(claimServerRejection(new Error("boom"), neverGiveBack())).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: bounded when nothing claims
// ---------------------------------------------------------------------------

describe("_noteServerFailure(): bounded", () => {
  it("keeps at most a few failures when nothing claims them", async () => {
    for (let i = 0; i < 1_000; i++) _noteServerFailure(Promise.resolve("boom"));
    await settle();
    let claimed = 0;
    while (claimServerRejection(new Error("boom"), neverGiveBack())) claimed++;
    expect(claimed).toBeGreaterThan(0);
    expect(claimed).toBeLessThanOrEqual(20);
  });
});
