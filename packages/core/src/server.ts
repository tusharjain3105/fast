// Server entry point — import from "@fast/core/server"
export type { FastServerContext } from "./ssr/render";
export { registerSSRRoute, renderToString, server, ssrFetch } from "./ssr/render";
export type { EmitFunction, EmitOptions, SseContext, SseHandler } from "./sse";
export { sse } from "./sse";
