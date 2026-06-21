import { describe, expect, test } from "bun:test";

import { transform } from "../src/index";

describe("Compiler — For loop reactivity", () => {
  test("wraps property access on For items in compute()", () => {
    const source = `
      const todos = store([{ id: 1, text: "item", done: false }]);
      const el = (
        <For each={todos}>
          {(todo) => (
            <input type="checkbox" checked={todo.done} />
          )}
        </For>
      );
    `;
    const result = transform("test.tsx", source);
    // This is WHAT IT SHOULD DO:
    expect(result.code).toContain("checked={compute(() => todo.done)}");
  });
});
