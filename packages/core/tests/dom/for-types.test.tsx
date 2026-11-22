import { describe, expect, it } from "bun:test";

import { For } from "../../src/dom/control-flow";
import { compute } from "../../src/reactivity/compute";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// ---------------------------------------------------------------------------
// <For>: the render function's item is typed from each, and it may return any
// JSX child. These functions are never rendered; tsc --noEmit (bun run check)
// is the test.
// ---------------------------------------------------------------------------

class MenuItem {
  constructor(
    public label: string,
    public href: string,
  ) {}

  get isExternal(): boolean {
    return this.href.startsWith("http");
  }
}

const appConfig = {
  menus: { primary: [new MenuItem("Home", "/"), new MenuItem("Docs", "https://docs.example")] },
};

function plainArray(): unknown[] {
  const links = [{ label: "Home", href: "/" }];
  return [
    <For each={links}>
      {(item, index) => {
        const label: string = item.label;
        const at: number = index;
        // @ts-expect-error - item has no nope
        item.nope;
        // @ts-expect-error - index is a number, not a string
        const wrong: string = index;
        return <a href={item.href}>{label + at + wrong}</a>;
      }}
    </For>,
  ];
}

function classInstances(): unknown[] {
  return [
    <For each={appConfig.menus.primary}>{(item) => item.label}</For>,
    <For each={appConfig.menus.primary}>
      {(item) => {
        const external: boolean = item.isExternal;
        // @ts-expect-error - MenuItem has no nope
        item.nope;
        return external ? <a href={item.href}>{item.label}</a> : null;
      }}
    </For>,
  ];
}

function constTuple(): unknown[] {
  const tabs = [
    { id: "a", label: "First" },
    { id: "b", label: "Second" },
  ] as const;
  return [
    <For each={tabs}>
      {(item) => {
        const id: "a" | "b" = item.id;
        // @ts-expect-error - item has no nope
        item.nope;
        return id;
      }}
    </For>,
  ];
}

function stateArray(): unknown[] {
  const todos = state([{ title: "Write", done: false }]);
  return [
    <For each={todos}>
      {(item, index) => {
        const title: string = item.title;
        const at: number = index;
        // @ts-expect-error - item has no nope
        item.nope;
        return `${at}: ${title}`;
      }}
    </For>,
  ];
}

function computeArray(): unknown[] {
  const todos = state([{ title: "Write", done: false }]);
  const open = compute(() => todos.value.filter((t) => !t.done));
  return [
    <For each={open}>
      {(item) => {
        const done: boolean = item.done;
        // @ts-expect-error - item has no nope
        item.nope;
        return <li>{done ? "done" : item.title}</li>;
      }}
    </For>,
  ];
}

function storeArray(): unknown[] {
  const board = store({ cards: [{ id: 1, text: "Card" }] });
  return [
    <For each={board.cards}>
      {(item) => {
        const id: number = item.id;
        // @ts-expect-error - item has no nope
        item.nope;
        return <li key={id}>{item.text}</li>;
      }}
    </For>,
  ];
}

function childShapes(): unknown[] {
  const nums = [1, 2, 3];
  const count = state(0);
  return [
    <For each={nums}>{(n) => n * 2}</For>,
    <For each={nums}>{(n) => (n > 1 ? <b>{n}</b> : undefined)}</For>,
    <For each={nums}>{(n) => [<i>{n}</i>, " ", String(n)]}</For>,
    <For each={nums}>
      {(n) => (
        <>
          <i>{n}</i>
          {count}
        </>
      )}
    </For>,
  ];
}

function rejected(): unknown[] {
  const links = [{ label: "Home" }];
  return [
    // @ts-expect-error - a row cannot render a plain object
    <For each={links}>{(item) => ({ text: item.label })}</For>,
    // @ts-expect-error - each must be an array
    <For each={42}>{(item) => item}</For>,
  ];
}

describe("For: types", () => {
  it("compiles under tsc", () => {
    for (const fn of [
      plainArray,
      classInstances,
      constTuple,
      stateArray,
      computeArray,
      storeArray,
      childShapes,
      rejected,
    ]) {
      expect(typeof fn).toBe("function");
    }
  });
});
