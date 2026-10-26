import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Elysia } from "elysia";

import { fastElysiaPlugin } from "../../src/adapters/elysia";

const TEST_PAGES_DIR = join(process.cwd(), "temp-pages-ws");

describe("fastElysiaPlugin: WebSocket registration", () => {
  beforeAll(() => {
    mkdirSync(TEST_PAGES_DIR, { recursive: true });
    // Create a mock ws.ts file
    writeFileSync(
      join(TEST_PAGES_DIR, "chat-ws.ts"),
      `
      export const open = ({ ws }) => {
        ws.join('room1');
      };
      export const message = ({ ws, data }) => {
        if (data === 'ping') {
          ws.send('pong');
        } else if (data === 'broadcast') {
          ws.broadcast('room1', 'hello');
        } else {
          ws.send(JSON.stringify({ echo: data }));
        }
      };
    `,
    );
  });

  afterAll(() => {
    rmSync(TEST_PAGES_DIR, { recursive: true, force: true });
  });

  it("registers a WebSocket route from a scanned ws.ts", async () => {
    const wsRoutes = [
      {
        path: "/ws/chat",
        filePath: join(TEST_PAGES_DIR, "chat-ws.ts"),
      },
    ];

    const app = new Elysia().use(fastElysiaPlugin([], wsRoutes)).listen(0);
    const port = app.server?.port;

    // Connect via native WebSocket
    const client = new WebSocket(`ws://localhost:${port}/ws/chat`);

    await new Promise<void>((resolve, reject) => {
      client.onopen = () => resolve();
      client.onerror = (e) => reject(e);
      setTimeout(() => reject("Timeout"), 1000);
    });

    // Send 'ping', expect 'pong'
    const pongPromise = new Promise<string>((resolve) => {
      client.onmessage = (event) => resolve(event.data);
    });
    client.send("ping");
    expect(await pongPromise).toBe("pong");

    client.close();
    app.stop();
  });

  it("pub-sub broadcast works", async () => {
    const wsRoutes = [
      {
        path: "/ws/chat",
        filePath: join(TEST_PAGES_DIR, "chat-ws.ts"),
      },
    ];

    const app = new Elysia().use(fastElysiaPlugin([], wsRoutes)).listen(0);
    const port = app.server?.port;

    const client1 = new WebSocket(`ws://localhost:${port}/ws/chat`);
    const client2 = new WebSocket(`ws://localhost:${port}/ws/chat`);

    await Promise.all([
      new Promise((r) => (client1.onopen = r)),
      new Promise((r) => (client2.onopen = r)),
    ]);

    const broadcastPromise = new Promise<string>((resolve) => {
      client2.onmessage = (event) => resolve(event.data);
    });

    client1.send("broadcast");

    expect(await broadcastPromise).toBe("hello");

    client1.close();
    client2.close();
    app.stop();
  });

  // PRD-145 task 3 review: Elysia parses a JSON frame; the body guard refuses it first.
  it("a JSON frame with a prototype key or past a limit is refused, the handler not run", async () => {
    const wsRoutes = [{ path: "/ws/chat", filePath: join(TEST_PAGES_DIR, "chat-ws.ts") }];
    const app = new Elysia().use(fastElysiaPlugin([], wsRoutes)).listen(0);
    const client = new WebSocket(`ws://localhost:${app.server?.port}/ws/chat`);
    await new Promise((r) => (client.onopen = r));
    const replies: unknown[] = [];
    client.onmessage = (event) => replies.push(JSON.parse(String(event.data)));
    const nextReply = async (): Promise<unknown> => {
      const count = replies.length;
      while (replies.length === count) await Bun.sleep(5);
      return replies.at(-1);
    };

    client.send('{"a":{"__proto__":{"admin":true}}}');
    expect(await nextReply()).toEqual({
      error: "invalid message",
      issues: ['Key "__proto__" is not allowed'],
    });
    client.send("[".repeat(100_000) + "]".repeat(100_000));
    expect(await nextReply()).toEqual({
      error: "invalid message",
      issues: ["Nested deeper than 64 levels"],
    });
    client.send('{"title":"ok"}');
    expect(await nextReply()).toEqual({ echo: { title: "ok" } });
    // A 2 KB binary frame is not JSON: it reaches the handler, not the guard.
    client.send(new Uint8Array(2048));
    const binary = (await nextReply()) as { echo?: unknown; error?: unknown };
    expect(binary.error).toBeUndefined();
    expect(binary.echo).toBeDefined();
    // Plain text past the string limit is not JSON either.
    client.send("y".repeat(2 * 1_048_576));
    expect(await nextReply()).toEqual({ echo: "y".repeat(2 * 1_048_576) });

    client.close();
    app.stop();
  });
});
