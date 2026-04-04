// Server entry point — import from "@fast/core/server"

export type { ColumnBuilder, ColumnDef, DbConfig, DbInstance, TableDef } from "./db";
export { column, createDb, table } from "./db";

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
export type { EmitFunction, EmitOptions, SseContext, SseHandler } from "./sse";
export { sse } from "./sse";
export type { FastServerContext } from "./ssr/render";
export { registerSSRRoute, renderToString, server, ssrFetch } from "./ssr/render";
