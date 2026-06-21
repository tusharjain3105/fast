import { describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { Fast } from "../../src/server/context";
import { renderToString } from "../../src/ssr/render";

// ---------------------------------------------------------------------------
// Task 5: Fast.server — concurrent request isolation
// ---------------------------------------------------------------------------

describe("Fast.server — concurrent request isolation", () => {
  it("50 concurrent renderToString calls each see only their own userId cookie", async () => {
    const CONCURRENCY = 50;

    const tasks = Array.from({ length: CONCURRENCY }, (_, i) => {
      const userId = `user-${i}`;
      return renderToString(
        () => {
          // Read the userId from Fast.server inside the render factory.
          const captured = Fast.server?.cookies.get("userId") ?? "none";
          return h("div", null, captured) as Node;
        },
        { cookies: { userId } },
      );
    });

    const results = await Promise.all(tasks);

    for (let i = 0; i < CONCURRENCY; i++) {
      // Match within element tags to avoid substring collisions (e.g. "user-1" ⊂ "user-10").
      expect(results[i]).toContain(`>user-${i}<`);
      for (let j = 0; j < CONCURRENCY; j++) {
        if (j !== i) {
          expect(results[i]).not.toContain(`>user-${j}<`);
        }
      }
    }
  });

  it("Fast.server is null after each renderToString scope exits", async () => {
    await renderToString(() => h("div", null) as Node, { cookies: { x: "1" } });
    expect(Fast.server).toBeNull();

    await renderToString(() => h("div", null) as Node, { cookies: { x: "2" } });
    expect(Fast.server).toBeNull();
  });

  it("no cross-request bleed: concurrent requests resolve with distinct contexts", async () => {
    const seen = new Set<string>();

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        renderToString(
          () => {
            const id = Fast.server?.cookies.get("reqId") ?? "none";
            seen.add(id);
            return h("div", null, id) as Node;
          },
          { cookies: { reqId: `req-${i}` } },
        ),
      ),
    );

    // Every request must have contributed its own unique ID.
    expect(seen.size).toBe(20);
    for (let i = 0; i < 20; i++) {
      expect(seen.has(`req-${i}`)).toBe(true);
    }
  });

  it("AsyncLocalStorage overhead adds less than 1ms per request on average", async () => {
    const WARMUP = 5;
    const MEASURED = 50;

    // Warm up JIT.
    for (let i = 0; i < WARMUP; i++) {
      await renderToString(() => h("div", null) as Node, {});
    }

    const start = performance.now();
    await Promise.all(
      Array.from({ length: MEASURED }, () => renderToString(() => h("div", null) as Node, {})),
    );
    const elapsed = performance.now() - start;
    const perRequest = elapsed / MEASURED;

    // < 1ms average per request for the storage overhead.
    expect(perRequest).toBeLessThan(1);
  });
});
