// PRD-49: a server function carries its wire id, so a form can name its action in the
// hidden input whichever copy of the module the function came from.

import { beforeEach, describe, expect, it } from "bun:test";

import { rpcClient } from "../../src/rpc/client";
import { _nameRpc, rpcIdOf } from "../../src/rpc/id";
import { rpc, rpcExportBindings, rpcId, rpcIdStamps } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";

beforeEach(() => _clearRpcRegistry());

describe("rpcIdOf(): the id a function carries", () => {
  it("is undefined for a plain function and for a non-function", () => {
    expect(rpcIdOf(async () => 1)).toBeUndefined();
    expect(rpcIdOf("x")).toBeUndefined();
    expect(rpcIdOf(undefined)).toBeUndefined();
  });

  it("the browser caller carries the id it posts", () => {
    expect(rpcIdOf(rpcClient("abc123"))).toBe("abc123");
  });

  it("registering a module stamps each rpc() export with its id", () => {
    const save = rpc(async (v: unknown) => v);
    registerRpcModule("server/signup.server.ts", { save });
    expect(rpcIdOf(save)).toBe(rpcId("server/signup.server.ts", "save"));
  });

  it("registering leaves an id the build stamped alone", () => {
    const save = rpc(async (v: unknown) => v);
    _nameRpc(save, "stamped");
    registerRpcModule("server/other.server.ts", { save });
    expect(rpcIdOf(save)).toBe("stamped");
  });
});

describe("rpcIdStamps(): what the server build appends to a .server module", () => {
  const source =
    `import { rpc } from "@fast/core/server";\n` +
    `export const createAccount = rpc(async (v) => v);\n` +
    `const hidden = rpc(async () => 1);\n` +
    `export { hidden as renamed };\n` +
    `export function helper() {}\n`;

  it("finds each rpc() export with its local name", () => {
    expect(rpcExportBindings(source)).toEqual([
      { local: "createAccount", exported: "createAccount" },
      { local: "hidden", exported: "renamed" },
    ]);
  });

  it("stamps each export with the id the registry derives for it", async () => {
    const stamped = source + rpcIdStamps("server/accounts.server.ts", source);
    const ids = new Function(
      "rpc",
      `${stamped
        .replace(/^import.*$/m, "")
        .replace(/export \{[^}]*\};/, "")
        .replaceAll("export ", "")}\nreturn [createAccount, hidden];`,
    )(rpc) as unknown[];
    expect(rpcIdOf(ids[0])).toBe(rpcId("server/accounts.server.ts", "createAccount"));
    expect(rpcIdOf(ids[1])).toBe(rpcId("server/accounts.server.ts", "renamed"));
  });

  it("is empty for a module with no rpc() export", () => {
    expect(rpcIdStamps("server/x.server.ts", "export const a = 1;\n")).toBe("");
  });
});
