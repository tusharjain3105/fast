/**
 * The minimal contract every server adapter implements: translate a standard
 * Fetch `Request` into a `Response` using Fast's routing + rendering pipeline.
 *
 * Today Elysia is the only concrete adapter (see `fastElysiaPlugin`). This
 * interface is the documented seam for future `fast/hono` and `fast/express`
 * adapters — they wrap their framework's request/response types and delegate to
 * the same core handler logic (`invokeRouteHandler`, `getRequestType`), so a
 * `route.ts` handler behaves identically regardless of the host server.
 */
export interface FastAdapter {
  handleRequest(request: Request): Promise<Response>;
}
