import { ECHO_BODY, expectedSsrBody, JSON_BODY, PLAINTEXT, userBody } from "../apps/shared/page";

export interface RouteSpec {
  name: string;
  method: "GET" | "POST";
  path: string;
  /** Request body for POST, sent as application/json. */
  requestBody?: string;
  /** Media type of the response, without parameters such as charset. */
  type: string;
  body: string;
}

/** PRD-68's five scenarios. Every server must return exactly `body` for each. */
export const ROUTES: RouteSpec[] = [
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
];

async function request(baseUrl: string, route: RouteSpec): Promise<Response> {
  return fetch(`${baseUrl}${route.path}`, {
    method: route.method,
    body: route.requestBody,
    headers: route.requestBody === undefined ? {} : { "content-type": "application/json" },
  });
}

/** Each route's body as served, keyed by route name. */
export async function fetchRoutes(baseUrl: string): Promise<Record<string, string>> {
  const bodies: Record<string, string> = {};
  for (const route of ROUTES) bodies[route.name] = await (await request(baseUrl, route)).text();
  return bodies;
}

function firstDifference(actual: string, expected: string): number {
  let index = 0;
  while (index < actual.length && actual[index] === expected[index]) index++;
  return index;
}

/** One line per route that is wrong; empty when the server conforms. */
export async function checkConformance(baseUrl: string): Promise<string[]> {
  const problems: string[] = [];
  for (const route of ROUTES) {
    let response: Response;
    try {
      response = await request(baseUrl, route);
    } catch (error) {
      problems.push(
        `${route.name}: request failed (${error instanceof Error ? error.message : String(error)})`,
      );
      continue;
    }
    const body = await response.text();
    if (response.status !== 200) {
      problems.push(`${route.name}: status ${response.status}, expected 200`);
      continue;
    }
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    if (type !== route.type)
      problems.push(`${route.name}: content-type ${type || "none"}, expected ${route.type}`);
    if (body !== route.body) {
      const at = firstDifference(body, route.body);
      problems.push(
        `${route.name}: body differs at byte ${at}: got ${JSON.stringify(body.slice(at, at + 40))}, expected ${JSON.stringify(route.body.slice(at, at + 40))}`,
      );
    }
  }
  return problems;
}
