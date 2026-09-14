// Server entry point — import from "@fast/core/server"

export { invokeRouteHandler } from "./adapters/handler";
export type { FastAdapter } from "./adapters/types";
export type { ColumnBuilder, ColumnDef, DbConfig, DbInstance, TableDef } from "./db";
export { column, createDb, table } from "./db";
export { withRequestContext } from "./rpc/context";
export { handleRpcRequest, RPC_PATH, type RpcHandlerOptions } from "./rpc/endpoint";
export { rpc, type RpcFunction } from "./rpc/marker";
export { registerRpcModule } from "./rpc/registry";
export type { RouteHandler, RouteHandlerContext } from "./router/routes";
export { scanRouteHandlers } from "./router/scanner";
export { Fast, serverStorage } from "./server/context";
export type { CookieAPI, CookieSetOptions } from "./server/cookie";
export {
  createCookieAPI,
  createCookieAPIFromHeader,
  createElysiaCookieAPI,
  parseCookieHeader,
} from "./server/cookie";
export { deriveLocale, deriveUser } from "./server/derive";
export type { ElysiaResponseSet } from "./server/headers";
export { getHeader, setHeader } from "./server/headers";
export { getRequestType, type RequestType } from "./server/request-type";
export type { EmitFunction, EmitOptions, SseContext, SseHandler } from "./sse";
export { sse } from "./sse";
export type { FastServerContext } from "./ssr/render";
export { registerSSRRoute, renderToString, server, ssrFetch } from "./ssr/render";
