import { describe, expect, it } from "bun:test";

import { rpcSignatures } from "../src/signatures";

// ---------------------------------------------------------------------------
// PRD-82 Task 3: a server function's parameters, read from its source
// ---------------------------------------------------------------------------
describe("rpcSignatures() — parameters and return type", () => {
  it("reads names, types and optionality", () => {
    const source = `import { rpc } from "@fast/core/server";
export const addTodo = rpc(async (title: string, done?: boolean, priority = 1): Promise<Todo> => {
  return { title, done, priority };
});`;
    expect(rpcSignatures("todos.server.ts", source)).toEqual({
      addTodo: {
        params: [
          { name: "title", type: "string", optional: false },
          { name: "done", type: "boolean", optional: true },
          { name: "priority", type: "number", optional: true, defaultValue: "1" },
        ],
        returns: "Promise<Todo>",
      },
    });
  });

  it("handles function expressions, rest, destructured and untyped parameters", () => {
    const source = `import { rpc as serverFn } from "@fast/core";
export const search = serverFn(async function ({ q, limit }: { q: string; limit: number }, ...tags: string[]) {
  return [];
});
export const ping = serverFn(async (x) => x);`;
    expect(rpcSignatures("s.server.ts", source)).toEqual({
      search: {
        params: [
          { name: "{ q, limit }", type: "{ q: string; limit: number }", optional: false },
          { name: "...tags", type: "string[]", optional: true },
        ],
        returns: null,
      },
      ping: { params: [{ name: "x", type: "unknown", optional: false }], returns: null },
    });
  });

  it("ignores exports that are not wrapped in the framework's rpc()", () => {
    const source = `import { rpc } from "@fast/core/server";
function rpcLike(f) { return f; }
export const helper = rpcLike(async (a: string) => a);
export function plain(a: string) { return a; }
export const real = rpc(async () => 1);`;
    expect(Object.keys(rpcSignatures("x.server.ts", source))).toEqual(["real"]);
  });

  it("returns nothing for a module that does not parse", () => {
    expect(rpcSignatures("broken.server.ts", "export const = rpc(")).toEqual({});
  });
});
