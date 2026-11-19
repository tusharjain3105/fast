import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CORS_HEADERS,
  CORS_MAX_AGE,
  CORS_METHODS,
  INTERNAL_BODY,
  INVALID_BODY,
  ME_BODY,
  SESSION_COOKIE,
  SESSION_COOKIE_NAME,
  UNAUTHORIZED_BODY,
} from "../apps/shared/batteries";
import {
  BATTERIES_SHELL_TAIL,
  ECHO_BODY,
  expectedSsrBody,
  expectedSsrMarkup,
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  STATIC_IMAGE_PATH,
  STATIC_TEXT_PATH,
  userBody,
} from "../apps/shared/page";

export interface RouteSpec {
  name: string;
  method: "GET" | "POST" | "OPTIONS";
  path: string;
  /** Request body for POST, sent as application/json. */
  requestBody?: string;
  /** Sent as well as the profile's cookie. */
  requestHeaders?: Record<string, string>;
  /** Replaces the profile's cookie; "" sends none. */
  cookie?: string;
  /** Media type of the response, without parameters such as charset; "" for none. */
  type: string;
  /** The exact body; base64 of the bytes when `binary`. */
  body: string;
  /**
   * "contains": the response, normalized by normalizeMarkup, must contain `body` (normalized
   * too) somewhere. For a full-stack framework's /ssr, whose shell is its own. Default "exact".
   */
  match?: "exact" | "contains";
  binary?: boolean;
  /** Defaults to 200. */
  status?: number;
  /** Checked on top of the profile's headers, and over them where both name one. */
  headers?: Record<string, RegExp>;
}

/** A route k6 loads; preflights are checked, never loaded. */
export interface LoadedRoute extends RouteSpec {
  method: "GET" | "POST";
}

function publicFile(path: string, encoding: "utf8" | "base64"): string {
  return readFileSync(join(PUBLIC_DIR, path.slice(1))).toString(encoding);
}

/**
 * PRD-68's five scenarios and PRD-106's two static files. Every server must return
 * exactly `body` for each.
 */
export const ROUTES: LoadedRoute[] = [
  { name: "plaintext", method: "GET", path: "/plaintext", type: "text/plain", body: PLAINTEXT },
  {
    name: "json",
    method: "GET",
    path: "/json",
    type: "application/json",
    body: JSON.stringify(JSON_BODY),
  },
  {
    name: "params",
    method: "GET",
    path: "/users/42",
    type: "application/json",
    body: JSON.stringify(userBody("42")),
  },
  {
    name: "post-json",
    method: "POST",
    path: "/echo",
    requestBody: JSON.stringify(ECHO_BODY),
    type: "application/json",
    body: JSON.stringify(ECHO_BODY),
  },
  { name: "ssr", method: "GET", path: "/ssr", type: "text/html", body: expectedSsrBody() },
  {
    name: "static-text",
    method: "GET",
    path: STATIC_TEXT_PATH,
    type: "text/plain",
    body: publicFile(STATIC_TEXT_PATH, "utf8"),
  },
  {
    name: "static-image",
    method: "GET",
    path: STATIC_IMAGE_PATH,
    type: "image/png",
    body: publicFile(STATIC_IMAGE_PATH, "base64"),
    binary: true,
  },
];

/**
 * `fast start` seals its inline <script> and <style> blocks with a nonce new for every
 * response (also with `security.csp: false`), so the attribute is dropped before any body
 * is compared. Nothing else of a body is.
 */
export function withoutNonces(body: string): string {
  return body.replace(/ nonce="[^"]*"/g, "");
}

/**
 * Fast names each built chunk `<name>-<8-character content hash>.js`, new whenever the build
 * changes; the expected pages write the hash as zeros. Only the hash inside a src or href is
 * read as zeros: the chunk's name, its path and every other byte are still compared.
 */
export function withoutAssetHashes(body: string): string {
  return body.replace(/( (?:src|href)="[^"]*-)[a-z0-9]{8}(\.(?:js|css)")/g, "$100000000$2");
}

async function bodyOf(route: RouteSpec, response: Response): Promise<string> {
  if (route.binary !== true) return withoutAssetHashes(withoutNonces(await response.text()));
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}

/**
 * What a batteries server is loaded with: the five PRD-68 routes plus /me, all with the
 * cookie. The static files are left out: the batteries apps measure middleware, not files.
 */
export const BATTERIES_ROUTES: LoadedRoute[] = [
  ...ROUTES.filter((route) => !route.name.startsWith("static-")).map((route) =>
    route.name === "ssr" ? { ...route, body: expectedSsrBody(BATTERIES_SHELL_TAIL) } : route,
  ),
  {
    name: "me",
    method: "GET",
    path: "/me",
    type: "application/json",
    body: JSON.stringify(ME_BODY),
  },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Checked on every batteries response; values such as the id and the timing differ per run. */
export const BATTERIES_HEADERS: Record<string, RegExp> = {
  "x-request-id": UUID,
  "access-control-allow-origin": /^\*$/,
  "server-timing": /^app;dur=\d+(\.\d+)?$/,
};

function exactly(value: string): RegExp {
  return new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

/** The answers the batteries add, checked for conformance but never loaded. */
export const BATTERIES_EDGE_ROUTES: RouteSpec[] = [
  {
    name: "request-id-reused",
    method: "GET",
    path: "/plaintext",
    requestHeaders: { "x-request-id": "bench-request-1" },
    type: "text/plain",
    body: PLAINTEXT,
    headers: { "x-request-id": exactly("bench-request-1") },
  },
  {
    name: "preflight",
    method: "OPTIONS",
    path: "/echo",
    requestHeaders: {
      origin: "http://client.test",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
    type: "",
    body: "",
    status: 204,
    headers: {
      "access-control-allow-methods": exactly(CORS_METHODS),
      "access-control-allow-headers": exactly(CORS_HEADERS),
      "access-control-max-age": exactly(CORS_MAX_AGE),
    },
  },
  {
    name: "me-anonymous",
    method: "GET",
    path: "/me",
    cookie: "",
    type: "application/json",
    body: JSON.stringify(UNAUTHORIZED_BODY),
    status: 401,
  },
  {
    name: "me-forged",
    method: "GET",
    path: "/me",
    cookie: `${SESSION_COOKIE_NAME}=7.forged`,
    type: "application/json",
    body: JSON.stringify(UNAUTHORIZED_BODY),
    status: 401,
  },
  {
    name: "echo-invalid",
    method: "POST",
    path: "/echo",
    requestBody: JSON.stringify({ ...ECHO_BODY, tags: "a" }),
    type: "application/json",
    body: JSON.stringify(INVALID_BODY),
    status: 400,
  },
  {
    name: "echo-not-json",
    method: "POST",
    path: "/echo",
    requestBody: "{not json",
    type: "application/json",
    body: JSON.stringify(INVALID_BODY),
    status: 400,
  },
  {
    name: "boom",
    method: "GET",
    path: "/boom",
    type: "application/json",
    body: JSON.stringify(INTERNAL_BODY),
    status: 500,
  },
];

/** The routes a server must answer, and what goes on and comes back with every request. */
export interface ConformanceProfile {
  routes: RouteSpec[];
  cookie?: string;
  headers?: Record<string, RegExp>;
}

export const BARE_PROFILE: ConformanceProfile = { routes: ROUTES };

/**
 * Next.js and SolidStart write their own document around a page, with their scripts and
 * hydration data, so /ssr must contain the rendered list rather than equal Fast's document.
 * Every other route stays byte-exact.
 */
export const FULL_STACK_PROFILE: ConformanceProfile = {
  routes: ROUTES.map((route) =>
    route.name === "ssr" ? { ...route, body: expectedSsrMarkup(), match: "contains" } : route,
  ),
};

/** What a server is checked with: `conformance` and `batteries` from its target. */
export function profileFor(target: {
  batteries?: boolean;
  conformance?: "exact" | "full-stack";
}): ConformanceProfile {
  if (target.batteries === true) return BATTERIES_PROFILE;
  return target.conformance === "full-stack" ? FULL_STACK_PROFILE : BARE_PROFILE;
}

/**
 * Markup two renderers can write differently for the same DOM, made one form: Solid's
 * hydration keys (data-hk) are dropped, and a `>` in text, which HTML does not require
 * escaping (Solid leaves it bare, React writes &gt;), is written bare.
 */
export function normalizeMarkup(html: string): string {
  return html.replace(/ data-hk="[^"]*"/g, "").replaceAll("&gt;", ">");
}

export const BATTERIES_PROFILE: ConformanceProfile = {
  routes: [...BATTERIES_ROUTES, ...BATTERIES_EDGE_ROUTES],
  cookie: SESSION_COOKIE,
  headers: BATTERIES_HEADERS,
};

async function request(
  baseUrl: string,
  route: RouteSpec,
  profile: ConformanceProfile,
): Promise<Response> {
  const headers: Record<string, string> = { ...route.requestHeaders };
  if (route.requestBody !== undefined) headers["content-type"] = "application/json";
  const cookie = route.cookie ?? profile.cookie ?? "";
  if (cookie !== "") headers.cookie = cookie;
  return fetch(`${baseUrl}${route.path}`, {
    method: route.method,
    body: route.requestBody,
    headers,
  });
}

/** The body's size in bytes, as one request to the route returns it. */
export async function responseBytes(
  baseUrl: string,
  route: RouteSpec,
  profile: ConformanceProfile = BARE_PROFILE,
): Promise<number> {
  const response = await request(baseUrl, route, profile);
  return (await response.arrayBuffer()).byteLength;
}

/** Each route's body as served, keyed by route name. */
export async function fetchRoutes(
  baseUrl: string,
  profile: ConformanceProfile = BARE_PROFILE,
): Promise<Record<string, string>> {
  const bodies: Record<string, string> = {};
  for (const route of profile.routes) {
    bodies[route.name] = await bodyOf(route, await request(baseUrl, route, profile));
  }
  return bodies;
}

/** Each route's checked header names that were present, sorted, keyed by route name. */
export async function fetchHeaderNames(
  baseUrl: string,
  profile: ConformanceProfile,
): Promise<Record<string, string[]>> {
  const names: Record<string, string[]> = {};
  for (const route of profile.routes) {
    const response = await request(baseUrl, route, profile);
    await response.body?.cancel();
    const checked = Object.keys({ ...profile.headers, ...route.headers });
    names[route.name] = checked.filter((name) => response.headers.has(name)).sort();
  }
  return names;
}

function firstDifference(actual: string, expected: string): number {
  let index = 0;
  while (index < actual.length && actual[index] === expected[index]) index++;
  return index;
}

/** One line per route that is wrong; empty when the server conforms. */
export async function checkConformance(
  baseUrl: string,
  profile: ConformanceProfile = BARE_PROFILE,
): Promise<string[]> {
  const problems: string[] = [];
  for (const route of profile.routes) {
    let response: Response;
    try {
      response = await request(baseUrl, route, profile);
    } catch (error) {
      problems.push(
        `${route.name}: request failed (${error instanceof Error ? error.message : String(error)})`,
      );
      continue;
    }
    const body = await bodyOf(route, response);
    const status = route.status ?? 200;
    if (response.status !== status) {
      problems.push(`${route.name}: status ${response.status}, expected ${status}`);
      continue;
    }
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    if (type !== route.type) {
      problems.push(
        `${route.name}: content-type ${type || "none"}, expected ${route.type || "none"}`,
      );
    }
    if (route.match === "contains") {
      if (!normalizeMarkup(body).includes(normalizeMarkup(route.body))) {
        problems.push(
          `${route.name}: body (${Buffer.byteLength(body)} bytes) does not contain the expected markup ${JSON.stringify(route.body.slice(0, 40))}...`,
        );
      }
    } else if (body !== route.body) {
      const at = firstDifference(body, route.body);
      problems.push(
        `${route.name}: body differs at byte ${at}: got ${JSON.stringify(body.slice(at, at + 40))}, expected ${JSON.stringify(route.body.slice(at, at + 40))}`,
      );
    }
    for (const [name, shape] of Object.entries({ ...profile.headers, ...route.headers })) {
      const value = response.headers.get(name);
      if (value === null) problems.push(`${route.name}: no ${name} header`);
      else if (!shape.test(value)) {
        problems.push(`${route.name}: ${name} ${JSON.stringify(value)} does not match ${shape}`);
      }
    }
  }
  return problems;
}

export interface SocketRoute {
  name: "ws-echo" | "ws-broadcast";
  path: string;
}

/** Served by the targets marked `sockets` only; checked with checkSocketConformance. */
export const SOCKET_ROUTES: SocketRoute[] = [
  { name: "ws-echo", path: "/ws-echo" },
  { name: "ws-broadcast", path: "/ws-broadcast" },
];

export const SOCKET_ECHO_MESSAGE = JSON.stringify({ id: 1, text: "hello" });
const BROADCAST_CLIENTS = 3;
const SOCKET_TIMEOUT_MS = 2000;
// The server joins a client to the room in its open handler, which can run after the client
// already sees the connection open (Fast's first one also imports the route module). So the
// sender tries again, a new id every RESEND_MS, until one message reaches every client.
const RESEND_MS = 200;
const POLL_MS = 10;

function broadcastMessage(id: number): string {
  return JSON.stringify({ id, sentAt: 0 });
}

function socketUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/^http/, "ws")}${path}`;
}

function openSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`did not open within ${SOCKET_TIMEOUT_MS}ms`));
    }, SOCKET_TIMEOUT_MS);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve(socket);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("connection failed"));
    };
  });
}

/** The next text frame, or null when none arrives in time. */
function nextMessage(socket: WebSocket): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), SOCKET_TIMEOUT_MS);
    socket.onmessage = (event) => {
      clearTimeout(timer);
      resolve(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString());
    };
  });
}

/** What the echo route sends back for SOCKET_ECHO_MESSAGE; "" when nothing came. */
export async function fetchSocketEcho(baseUrl: string): Promise<string> {
  const socket = await openSocket(socketUrl(baseUrl, "/ws-echo"));
  try {
    const reply = nextMessage(socket);
    socket.send(SOCKET_ECHO_MESSAGE);
    return (await reply) ?? "";
  } finally {
    socket.close();
  }
}

async function echoProblem(baseUrl: string): Promise<string | null> {
  const reply = await fetchSocketEcho(baseUrl);
  if (reply === SOCKET_ECHO_MESSAGE) return null;
  if (reply === "") return `ws-echo: no reply within ${SOCKET_TIMEOUT_MS}ms`;
  return `ws-echo: got ${JSON.stringify(reply)}, expected ${JSON.stringify(SOCKET_ECHO_MESSAGE)}`;
}

function inboxOf(socket: WebSocket): string[] {
  const inbox: string[] = [];
  socket.onmessage = (event) => {
    inbox.push(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString());
  };
  return inbox;
}

async function broadcastProblem(baseUrl: string): Promise<string | null> {
  const url = socketUrl(baseUrl, "/ws-broadcast");
  const clients: WebSocket[] = [];
  try {
    for (let index = 0; index < BROADCAST_CLIENTS; index++) clients.push(await openSocket(url));
    const inboxes = clients.map((client) => inboxOf(client));
    const sent: string[] = [];
    const deadline = Date.now() + SOCKET_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const message = broadcastMessage(sent.length + 1);
      sent.push(message);
      clients[0]?.send(message);
      const resendAt = Math.min(Date.now() + RESEND_MS, deadline);
      while (Date.now() < resendAt) {
        if (inboxes.every((inbox) => inbox.includes(message))) return null;
        await Bun.sleep(POLL_MS);
      }
    }
    for (const [index, inbox] of inboxes.entries()) {
      const client = `client ${index + 1} of ${BROADCAST_CLIENTS}`;
      const stray = inbox.find((frame) => !sent.includes(frame));
      if (stray !== undefined) {
        return `ws-broadcast: ${client} got ${JSON.stringify(stray)}, expected one of the ${sent.length} sent, e.g. ${JSON.stringify(sent[0])}`;
      }
      if (inbox.length === 0) {
        return `ws-broadcast: ${client} got nothing within ${SOCKET_TIMEOUT_MS}ms (client 1 sent ${sent.length})`;
      }
    }
    return `ws-broadcast: no message of the ${sent.length} client 1 sent reached all ${BROADCAST_CLIENTS} clients within ${SOCKET_TIMEOUT_MS}ms`;
  } finally {
    for (const client of clients) client.close();
  }
}

async function attempt(name: string, check: () => Promise<string | null>): Promise<string | null> {
  try {
    return await check();
  } catch (error) {
    return `${name}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * One line per WebSocket route that is wrong: the echo must come back byte for byte, and a
 * broadcast must reach every client in the room, the sender included.
 */
export async function checkSocketConformance(baseUrl: string): Promise<string[]> {
  const problems = [
    await attempt("ws-echo", () => echoProblem(baseUrl)),
    await attempt("ws-broadcast", () => broadcastProblem(baseUrl)),
  ];
  return problems.filter((problem): problem is string => problem !== null);
}
