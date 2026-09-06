import { describe, expect, it } from "bun:test";

import type { BunRedisLike } from "../src/adapters/redis";
import { RedisAdapter } from "../src/adapters/redis";

/**
 * What the Redis adapter sends over the wire.
 *
 * This is the half of Redis testing a fake can honestly do. It cannot tell you
 * how Redis behaves, so it does not try: `adapter-contract.test.ts` does that
 * against a real server and skips when there is none. What a fake can verify
 * is the translation layer, and that is where the bugs actually were.
 *
 * Bun's client is not ioredis. `mget` takes varargs rather than an array, and
 * passing an array throws at runtime. `expire` answers 1 or 0, not a boolean.
 * Both were found by probing a live server, and neither would survive a
 * refactor without something asserting the call shape. These tests run
 * everywhere, with no server and no container.
 */

interface Call {
  method: string;
  args: unknown[];
}

/** Records every call and returns whatever the test queues up. */
function fakeClient(returns: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      return Promise.resolve(returns[method]);
    };

  const client = {
    connect: record("connect"),
    get: record("get"),
    set: record("set"),
    del: record("del"),
    mget: record("mget"),
    incrby: record("incrby"),
    expire: record("expire"),
    publish: record("publish"),
    subscribe: record("subscribe"),
    unsubscribe: record("unsubscribe"),
    close: () => {
      calls.push({ method: "close", args: [] });
    },
  } as unknown as BunRedisLike;

  return { client, calls, of: (m: string) => calls.filter((c) => c.method === m) };
}

describe("SET", () => {
  it("sends EX with a whole-second ttl", async () => {
    const fake = fakeClient();
    await new RedisAdapter({ client: fake.client }).set("k", "v", 30);
    expect(fake.of("set")[0]?.args).toEqual(["k", "v", "EX", 30]);
  });

  it("rounds a sub-second ttl up to one second", async () => {
    // EX takes whole seconds. 0.4 would floor to 0, which Redis rejects
    // outright, so the value would never be stored at all.
    const fake = fakeClient();
    await new RedisAdapter({ client: fake.client }).set("k", "v", 0.4);
    expect(fake.of("set")[0]?.args).toEqual(["k", "v", "EX", 1]);
  });

  it("rounds a fractional ttl up rather than down", async () => {
    const fake = fakeClient();
    await new RedisAdapter({ client: fake.client }).set("k", "v", 10.2);
    expect(fake.of("set")[0]?.args).toEqual(["k", "v", "EX", 11]);
  });

  it("sends no EX at all when there is no ttl", async () => {
    const fake = fakeClient();
    await new RedisAdapter({ client: fake.client }).set("k", "v");
    expect(fake.of("set")[0]?.args).toEqual(["k", "v"]);
  });

  it("writes nothing for a non-positive ttl", async () => {
    // A caller computing `deadline - now` can land on zero or negative.
    // Storing that would mean "cache forever", the opposite of the intent.
    const fake = fakeClient();
    const adapter = new RedisAdapter({ client: fake.client });
    await adapter.set("k", "v", 0);
    await adapter.set("k", "v", -5);
    expect(fake.of("set")).toEqual([]);
  });
});

describe("MGET", () => {
  it("spreads keys as varargs, not as an array", async () => {
    // The bug this file exists for. Bun's mget is varargs; handing it an array
    // throws "Expected additional arguments to be a string or buffer".
    const fake = fakeClient({ mget: ["1", "2"] });
    await new RedisAdapter({ client: fake.client }).mget(["a", "b"]);
    expect(fake.of("mget")[0]?.args).toEqual(["a", "b"]);
  });

  it("maps a null reply to undefined, in place", async () => {
    const fake = fakeClient({ mget: ["1", null, "3"] });
    const got = await new RedisAdapter({ client: fake.client }).mget(["a", "b", "c"]);
    expect(got).toEqual(["1", undefined, "3"]);
  });

  it("sends no command for an empty key list", async () => {
    // MGET with no keys is a syntax error at the server.
    const fake = fakeClient();
    expect(await new RedisAdapter({ client: fake.client }).mget([])).toEqual([]);
    expect(fake.of("mget")).toEqual([]);
  });
});

describe("GET", () => {
  it("maps a null reply to undefined so a miss is distinguishable", async () => {
    const fake = fakeClient({ get: null });
    expect(await new RedisAdapter({ client: fake.client }).get("k")).toBeUndefined();
  });

  it("passes an empty string through as a hit", async () => {
    const fake = fakeClient({ get: "" });
    expect(await new RedisAdapter({ client: fake.client }).get("k")).toBe("");
  });
});

describe("DEL", () => {
  it("spreads keys as varargs", async () => {
    const fake = fakeClient({ del: 2 });
    await new RedisAdapter({ client: fake.client }).del("a", "b");
    expect(fake.of("del")[0]?.args).toEqual(["a", "b"]);
  });

  it("sends no command for an empty key list", async () => {
    const fake = fakeClient();
    expect(await new RedisAdapter({ client: fake.client }).del()).toBe(0);
    expect(fake.of("del")).toEqual([]);
  });
});

describe("EXPIRE", () => {
  it("reads Redis's 1 as true and 0 as false", async () => {
    // Redis answers an integer here, not a boolean. `Boolean(0)` would be
    // right by accident and `!!reply` wrong the moment the reply is a string.
    expect(
      await new RedisAdapter({ client: fakeClient({ expire: 1 }).client }).expire("k", 5),
    ).toBe(true);
    expect(
      await new RedisAdapter({ client: fakeClient({ expire: 0 }).client }).expire("k", 5),
    ).toBe(false);
  });

  it("rounds a sub-second ttl up", async () => {
    const fake = fakeClient({ expire: 1 });
    await new RedisAdapter({ client: fake.client }).expire("k", 0.2);
    expect(fake.of("expire")[0]?.args).toEqual(["k", 1]);
  });
});

describe("INCRBY", () => {
  it("passes the key and the amount", async () => {
    const fake = fakeClient({ incrby: 5 });
    expect(await new RedisAdapter({ client: fake.client }).incrBy("hits", 5)).toBe(5);
    expect(fake.of("incrby")[0]?.args).toEqual(["hits", 5]);
  });
});

describe("connection handling", () => {
  it("does not reconnect when a client was supplied", async () => {
    const fake = fakeClient();
    const adapter = new RedisAdapter({ client: fake.client });
    await adapter.get("a");
    await adapter.get("b");
    expect(fake.of("connect")).toEqual([]);
  });

  it("opens one connection for a burst of concurrent first calls", async () => {
    // A cold start fires many requests at once. Connecting per request would
    // open a socket per request and then throw most of them away.
    let created = 0;
    const fake = fakeClient({ get: null });
    const adapter = new RedisAdapter({
      createClient: () => {
        created++;
        return fake.client;
      },
    });
    await Promise.all([adapter.get("a"), adapter.get("b"), adapter.get("c")]);
    expect(created).toBe(1);
    expect(fake.of("connect")).toHaveLength(1);
  });
});

describe("pub/sub", () => {
  it("subscribes on a second connection, not the command one", async () => {
    // A server speaking RESP2 rejects every non-pubsub command on a subscribed
    // connection. A dedicated link costs one socket and removes the question.
    const command = fakeClient();
    const subscriber = fakeClient();
    let handedOut = 0;
    const adapter = new RedisAdapter({
      createClient: () => (handedOut++ === 0 ? command.client : subscriber.client),
    });
    await adapter.get("k");
    await adapter.subscribe("room", () => {});
    expect(handedOut).toBe(2);
    expect(subscriber.of("subscribe")).toHaveLength(1);
    expect(command.of("subscribe")).toEqual([]);
  });

  it("unsubscribes with the same wrapped handler it subscribed", async () => {
    // Redis removes a listener by identity. Passing a fresh wrapper would
    // leave the original attached and the channel delivering forever.
    const fake = fakeClient();
    const adapter = new RedisAdapter({ createClient: () => fake.client });
    const off = await adapter.subscribe("room", () => {});
    await off();
    expect(fake.of("unsubscribe")[0]?.args[1]).toBe(fake.of("subscribe")[0]?.args[1]);
  });

  it("delivers the raw message to the handler", async () => {
    const fake = fakeClient();
    const adapter = new RedisAdapter({ createClient: () => fake.client });
    const seen: string[] = [];
    await adapter.subscribe("room", (m) => seen.push(m));
    const wrapped = fake.of("subscribe")[0]?.args[1] as (m: string) => void;
    wrapped("hello");
    expect(seen).toEqual(["hello"]);
  });

  it("survives a subscriber that throws", async () => {
    // One broken SSE stream must not take down the connection's dispatch.
    const fake = fakeClient();
    const adapter = new RedisAdapter({ createClient: () => fake.client });
    await adapter.subscribe("room", () => {
      throw new Error("subscriber blew up");
    });
    const wrapped = fake.of("subscribe")[0]?.args[1] as (m: string) => void;
    expect(() => wrapped("hello")).not.toThrow();
  });

  it("publishes on the command connection", async () => {
    const fake = fakeClient();
    await new RedisAdapter({ client: fake.client }).publish("room", "payload");
    expect(fake.of("publish")[0]?.args).toEqual(["room", "payload"]);
  });
});
