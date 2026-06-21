import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Elysia } from "elysia";

import { fastElysiaPlugin } from "../../src/adapters/elysia";

const TEST_PAGES_DIR = join(process.cwd(), "temp-pages-ws");

describe("fastElysiaPlugin — WebSocket registration", () => {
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
});
