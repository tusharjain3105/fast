// PRD-47 criterion 5 — what a .server.ts module becomes in the browser.
//
// Today every export becomes a stand-in that throws. That stays true for
// everything except an export wrapped in rpc(), which becomes a caller instead.
// The two halves of the boundary meet here: the file convention already kept
// the source out of the bundle, and this decides which of its names the browser
// is allowed to reach back through.

import { describe, expect, it } from "bun:test";

import { rpcId } from "../../src/rpc/marker";
import { generateServerModuleStub } from "../../src/stubs/server-module";

const SOURCE = `
  import { rpc } from "@fast/core/server";
  export const listRiffs = rpc(async (limit) => db.select().limit(limit));
  export function hashPassword(pw) { return argon2(pw); }
  export const SALT_ROUNDS = 12;
`;

describe("a module with one wrapped export", () => {
  const stub = generateServerModuleStub(
    "routes/riffs.server.ts",
    ["listRiffs", "hashPassword", "SALT_ROUNDS"],
    undefined,
    SOURCE,
  );

  it("makes the wrapped export a caller", () => {
    expect(stub).toContain("export const listRiffs = rpcClient(");
  });

  it("embeds the id the server derives for it", () => {
    // Both sides compute this from the module path and the export name, so a
    // mismatch here is a call that can never be answered.
    expect(stub).toContain(JSON.stringify(rpcId("routes/riffs.server.ts", "listRiffs")));
  });

  it("leaves every other export throwing, exactly as before", () => {
    expect(stub).toContain(
      'export const hashPassword = serverOnly("routes/riffs.server.ts", "hashPassword")',
    );
    expect(stub).toContain(
      'export const SALT_ROUNDS = serverOnly("routes/riffs.server.ts", "SALT_ROUNDS")',
    );
  });

  it("does not leak the readable module path into the caller argument", () => {
    // The path appears in the serverOnly messages, which is fine: those are
    // developer-facing and never travel. The id must not repeat it.
    const callerLine = stub.split("\n").find((l) => l.includes("rpcClient")) ?? "";
    expect(callerLine).not.toContain("riffs.server");
  });

  it("imports both helpers it uses", () => {
    expect(stub).toContain("serverOnly");
    expect(stub).toContain("rpcClient");
  });
});

describe("a module with no wrapped exports", () => {
  it("produces exactly what it produces today", () => {
    // No rpc() anywhere means nothing changes, so existing projects see no
    // difference in their client bundles.
    const plain = `export function hashPassword(pw) { return argon2(pw); }`;
    const before = generateServerModuleStub("lib/crypto.server.ts", ["hashPassword"]);
    const after = generateServerModuleStub(
      "lib/crypto.server.ts",
      ["hashPassword"],
      undefined,
      plain,
    );
    expect(after).toBe(before);
  });

  it("does not import the rpc client it would never use", () => {
    const plain = `export const SALT = 12;`;
    expect(generateServerModuleStub("lib/c.server.ts", ["SALT"], undefined, plain)).not.toContain(
      "rpcClient",
    );
  });
});

describe("what the scan will not be talked into", () => {
  it("does not make a caller from a project's own function named rpc", () => {
    const source = `
      function rpc(x) { return x; }
      export const notAnEndpoint = rpc(async () => 1);
    `;
    const stub = generateServerModuleStub("lib/x.server.ts", ["notAnEndpoint"], undefined, source);
    expect(stub).toContain("serverOnly");
    expect(stub).not.toContain("rpcClient");
  });

  it("does not make a caller from a commented-out one", () => {
    const source = `
      import { rpc } from "@fast/core/server";
      // export const ghost = rpc(async () => 1);
      export const real = rpc(async () => 1);
    `;
    const stub = generateServerModuleStub("lib/x.server.ts", ["ghost", "real"], undefined, source);
    expect(stub).toContain("export const ghost = serverOnly(");
    expect(stub).toContain("export const real = rpcClient(");
  });

  it("keeps a default export throwing, since rpc() is named-export only", () => {
    const source = `
      import { rpc } from "@fast/core/server";
      export default function secret() {}
    `;
    const stub = generateServerModuleStub("lib/x.server.ts", ["default"], undefined, source);
    expect(stub).toContain("export default serverOnly(");
  });
});
