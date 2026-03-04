// Server entry point — import from "@fast/core/server"
export type { FastServerContext } from "./ssr/render";
export { registerSSRRoute, renderToString, server, ssrFetch } from "./ssr/render";
