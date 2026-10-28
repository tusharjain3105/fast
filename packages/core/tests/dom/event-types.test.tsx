import { describe, expect, it } from "bun:test";

// ---------------------------------------------------------------------------
// PRD-96 Task 1: JSX handler props type `this` and the element argument
// These functions are never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function accepted(): unknown[] {
  return [
    <div
      onClick={function (event, el) {
        const self: HTMLDivElement = this;
        const own: HTMLDivElement = el;
        const mouse: MouseEvent = event;
        return [self, own, mouse];
      }}
    />,
    <div onClickOutside={(_event, el) => el.hidden === true} />,
    <div onVisible={(entry, el) => entry.target === el} />,
    <input
      onInput={function (_event, el) {
        return this.value + el.value;
      }}
    />,
    <input onValueChange={(value, el) => value === el.value} />,
    <input onDebouncedChange={(value, el) => value === el.value} />,
    <button onDebouncedClick={[(_event, el) => el.disabled, 500]} />,
    <input onFocus={(event, el) => event.relatedTarget === el} />,
    <form onFocusWithin={(_event, el) => el.reset()} />,
    // Handlers that ignore the new argument still type.
    <div onClick={(event: MouseEvent) => event.preventDefault()} />,
    <div onClick={() => undefined} />,
    <svg onClick={(_event, el) => el.viewBox} />,
  ];
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - a div has no value
    <div onClick={(_event, el) => el.value} />,
    <div
      onClickOutside={function () {
        // @ts-expect-error - a div has no value, through this either
        return this.value;
      }}
    />,
  ];
}

describe("JSX types - event handlers know their element", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
