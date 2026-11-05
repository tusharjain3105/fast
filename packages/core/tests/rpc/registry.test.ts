// PRD-47 criterion 3 — what the server will answer to.
//
// The registry is the allowlist. An id that is not in it cannot be invoked, and
// nothing puts an id in it except an export that was wrapped in rpc(). That is
// what makes forgetting the wrapper fail closed rather than open.

import { beforeEach, describe, expect, it } from "bun:test";

import { rpc, rpcId } from "../../src/rpc/marker";
import {
  _clearRpcRegistry,
  lookupRpc,
  registeredRpcIds,
  registerRpcModule,
} from "../../src/rpc/registry";

beforeEach(() => {
  _clearRpcRegistry();
});

const listRiffs = rpc(async (limit: number) => ({ limit }));
const createRiff = rpc(async () => ({ created: true }));

describe("registerRpcModule", () => {
  it("registers one entry per rpc() export", () => {
    registerRpcModule("routes/riffs.server.ts", { listRiffs, createRiff });
    expect(registeredRpcIds().length).toBe(2);
  });

  it("registers nothing for an export that was not wrapped", () => {
    // The whole security story in one assertion: a helper beside a server
    // function must not become an endpoint because it shares a file.
    registerRpcModule("routes/riffs.server.ts", {
      listRiffs,
      hashPassword: async (pw: string) => `hashed:${pw}`,
      SALT_ROUNDS: 12,
      nothing: undefined,
    });
    expect(registeredRpcIds().length).toBe(1);
    expect(lookupRpc(rpcId("routes/riffs.server.ts", "hashPassword"))).toBeUndefined();
  });

  it("files each export under the id both sides derive", () => {
    registerRpcModule("routes/riffs.server.ts", { listRiffs });
    expect(lookupRpc(rpcId("routes/riffs.server.ts", "listRiffs"))).toBeDefined();
  });

  it("gives the same export name in two modules distinct ids", () => {
    registerRpcModule("routes/riffs.server.ts", { list: listRiffs });
    registerRpcModule("routes/users.server.ts", { list: createRiff });
    expect(registeredRpcIds().length).toBe(2);
    expect(lookupRpc(rpcId("routes/riffs.server.ts", "list"))).toBeDefined();
    expect(lookupRpc(rpcId("routes/users.server.ts", "list"))).toBeDefined();
  });

  it("replaces rather than duplicates when a module is registered again", () => {
    // Which is what a dev-server reload does on every save.
    registerRpcModule("routes/riffs.server.ts", { listRiffs, createRiff });
    registerRpcModule("routes/riffs.server.ts", { listRiffs });
    expect(registeredRpcIds().length).toBe(1);
    expect(lookupRpc(rpcId("routes/riffs.server.ts", "createRiff"))).toBeUndefined();
  });

  it("drops an export that stopped being wrapped", () => {
    // Deleting the rpc() wrapper has to remove the endpoint, not leave the
    // previous registration answering requests.
    registerRpcModule("routes/riffs.server.ts", { listRiffs });
    registerRpcModule("routes/riffs.server.ts", { listRiffs: async () => ({}) });
    expect(lookupRpc(rpcId("routes/riffs.server.ts", "listRiffs"))).toBeUndefined();
  });

  it("keeps other modules' entries when one is re-registered", () => {
    registerRpcModule("routes/riffs.server.ts", { listRiffs });
    registerRpcModule("routes/users.server.ts", { createRiff });
    registerRpcModule("routes/riffs.server.ts", {});
    expect(lookupRpc(rpcId("routes/users.server.ts", "createRiff"))).toBeDefined();
  });
});

describe("lookupRpc", () => {
  it("returns undefined for an id nobody registered, rather than throwing", () => {
    // The endpoint answers unknown and malformed identically. Throwing here
    // would tempt a caller into distinguishing them.
    expect(lookupRpc("0".repeat(32))).toBeUndefined();
  });

  it("returns undefined for a malformed id", () => {
    expect(lookupRpc("")).toBeUndefined();
    expect(lookupRpc("../../etc/passwd")).toBeUndefined();
  });

  it("returns something callable, with its own arguments intact", async () => {
    registerRpcModule("routes/riffs.server.ts", { listRiffs });
    const entry = lookupRpc(rpcId("routes/riffs.server.ts", "listRiffs"));
    expect(await entry?.fn(7)).toEqual({ limit: 7 });
  });

  it("carries the readable name, so a log line can say what failed", () => {
    registerRpcModule("routes/riffs.server.ts", { listRiffs });
    const entry = lookupRpc(rpcId("routes/riffs.server.ts", "listRiffs"));
    expect(entry?.describe).toBe("routes/riffs.server.ts#listRiffs");
  });
});
