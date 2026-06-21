import type { Elysia } from "elysia";

import type { SessionInstance } from "./types";

/**
 * Elysia plugin that wires a SessionInstance into the request context.
 * After mounting, each handler receives `ctx.session` with:
 *   - `data`     — the decoded session payload (or null if no session)
 *   - `set(data)` — encode + write session cookie on the current response
 *   - `destroy()` — clear the session cookie on the current response
 */
export function deriveSession<TData extends Record<string, unknown>>(
  session: SessionInstance<TData>,
) {
  return (app: Elysia) =>
    app.derive(async ({ request, set: elysiaSet }) => {
      // Lazily build a Response-like shim that writes into Elysia's set.headers.
      // This avoids materialising a real Response object during the derive phase.
      const headerShim = {
        headers: {
          set(key: string, value: string) {
            elysiaSet.headers[key] = value;
          },
          get(key: string): string | null {
            return (elysiaSet.headers[key] as string | undefined) ?? null;
          },
        },
      } as unknown as Response;

      const data = await session.get(request);

      return {
        session: {
          data,
          async set(newData: TData): Promise<void> {
            await session.set(headerShim, newData);
          },
          async destroy(): Promise<void> {
            await session.destroy(headerShim, request);
          },
        },
      };
    });
}
