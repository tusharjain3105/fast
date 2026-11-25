// Public surface of @fast/core.
//
// This entry must stay importable in a browser build. Server-only surface lives
// on subpaths: database helpers on @fast/core/server (which already exports
// column/createDb/table), the Elysia adapter on @fast/core/elysia. Re-exporting
// ./db here pulled bun:sqlite into every browser bundle of the barrel.

/**
 * Every route the app serves, keyed by its file-style path (`/users/[id]`) or
 * its `path` override. `fast dev` and `fast build` augment it from
 * `.fast/routes.d.ts`; while it is empty, any path string is accepted.
 */
export interface RouteMap {}

/**
 * The app's own types. `fast dev` and `fast build` augment it from `.fast/routes.d.ts` with
 * `config`, the type of fast.config.ts's default export, so `preference(name)` is typed
 * from the `preferences` it declares; while it is empty, any name is accepted. It also gains
 * `routes`, the shape of the `routes` object (PRD-161); until then `routes` is typed loosely.
 */
export interface FastRegister {}

/**
 * Every topic a socket joins or broadcasts to by a literal name, to the messages its
 * sockets send (PRD-88). `fast dev` and `fast build` augment it from `.fast/routes.d.ts`;
 * while it is empty, `publish()` accepts any topic.
 */
export interface TopicMap {}

export type { Ctx, LoaderArgs, ParamsOf, RoutePath } from "./router/route-types";
export {
  _installRoutes,
  type _RouteFn,
  type _RoutesData,
  routes,
  type RouteHref,
  type RouteLinkOptions,
  type Routes,
} from "./router/routes-object";
export type { _RouteModule, LayoutTitleExports, Route, TitleContext } from "./router/route-type";
export type { TitleTemplateFor } from "./router/title";
export { matchPath, type RouteParams } from "./router/match-path";

export { invokeRouteHandler } from "./adapters/handler";
export type { FastAdapter } from "./adapters/types";
export type {
  ErrorBoundaryProps,
  ForProps,
  MatchProps,
  ShowProps,
  SwitchProps,
} from "./dom/control-flow";
export { _bindSource } from "./dom/binding";
export { conditional, ErrorBoundary, For, Match, Show, Switch } from "./dom/control-flow";
export { _resetDynamicIds, Dynamic } from "./dom/dynamic";
export type { LifecycleType } from "./dom/events";
export {
  fireMountLifecycles,
  fireUnmountLifecycles,
  LIFECYCLE_EVENTS,
  makeGuardedUpdate,
  NON_BUBBLING_EVENTS,
  normalizeEventName,
  registerEvent,
  registerLifecycle,
  unregisterEvent,
} from "./dom/events";
export { _getNodeKey, Fragment, h } from "./dom/h";
export type { IconChild, IconComponent, IconNode, IconProps } from "./dom/icon";
export { _icon } from "./dom/icon";
export type { OutletProps } from "./dom/layout-outlet";
export type {
  MarkdownComponent,
  MarkdownElement,
  MarkdownHeading,
  MarkdownOverride,
  MarkdownProps,
} from "./dom/markdown";
export { _renderOutletSSR, Outlet, ProgressBar } from "./dom/layout-outlet";
export type { LazyProps } from "./dom/lazy-component";
export { Lazy } from "./dom/lazy-component";
export type { PortalProps, PortalTargetProps } from "./dom/portal";
export {
  _deregisterPortalTarget,
  _registerPortalTarget,
  hydratePortals,
  Portal,
  PortalTarget,
} from "./dom/portal";
export {
  registerBlurWithin,
  registerClickOutside,
  registerDebouncedChange,
  registerDebouncedClick,
  registerFocusWithin,
  registerHidden,
  registerResize,
  registerValueChange,
  registerVisible,
  SYNTHETIC_EVENTS,
} from "./dom/synthetic-events";
export { sanitizeHtml, type SanitizeHtmlOptions } from "./dom/sanitize-html";
export { trustedHtml, type TrustedHtml } from "./dom/trusted-html";
export type { LazyDescriptor } from "./lazy";
export { lazy } from "./lazy";
export { batch } from "./reactivity/batch";
export type { ChannelConnection, ChannelOptions } from "./reactivity/channel";
export { channel } from "./reactivity/channel";
export type { Computed } from "./reactivity/compute";
export { _readImported, _unwrapImported, compute } from "./reactivity/compute";
export { getActiveEffect, snapshot, withTracking } from "./reactivity/context";
export type { DevtoolsHooks, NodeType } from "./reactivity/devtools-hooks";
export { __fastDevName, _installDevtools } from "./reactivity/devtools-hooks";
export { _getEventHandlerMap, _nextEventId, _resetEventRegistry, _setSSR } from "./reactivity/env";
export { Form, type FormProps } from "./dom/form";
export type {
  BindProps,
  FormConfig,
  FormField,
  FormInstance,
  FormValues,
  ValidateOn,
} from "./reactivity/form";
export { bind, form } from "./reactivity/form";
export type { QueryResult } from "./reactivity/query";
export { query } from "./reactivity/query";
export type { DeepReadonly, MutableState, State, StateOptions } from "./reactivity/state";
export { state } from "./reactivity/state";
export type { StoreOptions } from "./reactivity/store";
export { store } from "./reactivity/store";
export { generateRouteConfig } from "./router/config-gen";
export { type GuardContext, type GuardFn, type RedirectResult, redirect } from "./router/guards";
export type { RouteManifest } from "./router/manifest-gen";
export {
  buildManifestFromChunks,
  buildManifestSource,
  parseManifestSource,
} from "./router/manifest-gen";
export {
  _clearPrefetchRegistry,
  _getPrefetchRegistry,
  registerChunkUrl,
  triggerPrefetch,
} from "./router/prefetch";
export {
  type HttpMethod,
  matchRoute,
  type RenderMode,
  type RouteComponent,
  type RouteConfig,
  type RouteHandler,
  type RouteHandlerContext,
  registerRoutes,
} from "./router/routes";
export type { PageResult } from "./dom/page-result";
export {
  type LayoutProps,
  LOADER_STATE_KEY,
  type LoaderData,
  type PageProps,
  pageProps,
} from "./router/loader";
export type { InternalUrlState, UrlStore } from "./router/url";
export { _reinitUrlStore, createUrlStore, navigate, setActivePattern, url } from "./router/url";
export type {
  SearchParam,
  SearchParamArrayOptions,
  SearchParamHrefPair,
  SearchParamOptions,
  SearchParamParser,
  SearchParamWriteOptions,
} from "./router/search-param";
export { searchParam } from "./router/search-param";
export type { Preference, PreferenceName, PreferenceValueOf } from "./preferences/preference";
export { preference } from "./preferences/preference";
export { Fast } from "./server/context";
export { getRequestType, type RequestType } from "./server/request-type";
export { hydrate } from "./ssr/hydrate";
export type { ISRCacheStatus, ISRResult } from "./ssr/isr";
export { _clearISRCache, handleISRRequest } from "./ssr/isr";
export { patchDynamicHoles, renderPPRHoles, renderPPRShell } from "./ssr/ppr";
export type { FastServerContext } from "./ssr/render";
export { registerSSRRoute, renderToString, server, ssrFetch } from "./ssr/render";
export type { StaticBuildOptions, StaticBuildResult } from "./ssr/static";
export { buildStaticPages, renderStaticPage } from "./ssr/static";
export { error, type HttpError, isHttpError } from "./server/http-error";
export { isValidationError, type ValidationError, type ValidationIssue } from "./validation/error";
export {
  socket,
  type SocketClient,
  type SocketOptions,
  type SocketPath,
  type SocketStatus,
  socketUrl,
} from "./socket/client";
export {
  defineSocket,
  type ServerSocket,
  type _SocketSend,
  type SocketDefinition,
  typed,
  type UpgradeContext,
} from "./socket/define";
export { publish } from "./socket/publish";
export type { StandardIssue, StandardResult, StandardSchemaV1 } from "./socket/standard-schema";
