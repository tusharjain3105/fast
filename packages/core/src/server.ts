// Server entry point — import from "@fast/core/server"

/**
 * Request-scoped values middleware hands to handlers and loaders. Empty until an
 * app (or PRD-70) extends it with interface merging.
 */
export interface Locals {}

export type { Ctx, LoaderArgs } from "./router/route-types";

export { invokeRouteHandler } from "./adapters/handler";
export type { FastAdapter } from "./adapters/types";
export type {
  ColumnBuilder,
  ColumnDef,
  ColumnKind,
  ColumnReference,
  Db,
  DbConfig,
  DbInstance,
  ForeignKeyAction,
  ForeignKeyOptions,
  SqlFragment,
  Table,
  TableDef,
} from "./db";
export { column, createDb, sql, table } from "./db";
export {
  type DbConstraint,
  type DbError,
  type FindOptions,
  type InsertOf,
  isDbError,
  type OrderBy,
  type RowOf,
  type SqlParam,
  type SqlRunner,
  type TableApi,
  type UpdateOf,
  type Where,
} from "./server/db-table";
export { compose } from "./middleware/compose";
export { cors, type CorsOptions, type CorsOrigin } from "./middleware/cors";
export { MiddlewareError } from "./middleware/errors";
export { rateLimit, type RateLimitOptions } from "./middleware/rate-limit";
export { isRedirectResponse, redirectResponse, toNavRedirect } from "./middleware/redirect";
export { coveredPrefixes, isCoveredPath, resolveChain } from "./middleware/resolve";
export { runChain, type RunChainOptions } from "./middleware/run";
export { scanMiddleware, type ScanMiddlewareOptions } from "./middleware/scan";
export type {
  MaybeResponse,
  Middleware,
  MiddlewareContext,
  MiddlewareEntry,
  Next,
} from "./middleware/types";
export { withRequestContext } from "./rpc/context";
export { handleRpcRequest, RPC_PATH, type RpcHandlerOptions } from "./rpc/endpoint";
export { rpc, type RpcFunction } from "./rpc/marker";
export { registerRpcModule } from "./rpc/registry";
export type { RouteHandler, RouteHandlerContext } from "./router/routes";
export { Fast, serverStorage } from "./server/context";
export type { CookieAPI, CookieSetOptions } from "./server/cookie";
export {
  createCookieAPI,
  createCookieAPIFromHeader,
  createElysiaCookieAPI,
  parseCookieHeader,
} from "./server/cookie";
export { CSRF_COOKIE, CSRF_FIELD, csrfToken } from "./server/csrf";
export { deriveLocale, deriveUser } from "./server/derive";
export type { ElysiaResponseSet } from "./server/headers";
export { getHeader, setHeader } from "./server/headers";
export { getRequestType, type RequestType } from "./server/request-type";
export type { EmitFunction, EmitOptions, SseContext, SseHandler } from "./sse";
export { sse } from "./sse";
export type { FastServerContext } from "./ssr/render";
export { registerSSRRoute, renderToString, server, ssrFetch } from "./ssr/render";
export { error, type HttpError, isHttpError } from "./server/http-error";
export {
  defineSocket,
  type ServerSocket,
  type SocketDefinition,
  typed,
  type UpgradeContext,
} from "./socket/define";
export { publish } from "./socket/publish";
export type { StandardSchemaV1 } from "./socket/standard-schema";
export { isValidationError, type ValidationError, type ValidationIssue } from "./validation/error";
export { isResponseValidationError, type ResponseValidationError } from "./validation/response";
export {
  route,
  type RouteInput,
  type RouteSchemas,
  type ValidatedRouteHandler,
} from "./validation/route";
