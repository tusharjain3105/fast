/** @jsxImportSource @kitajs/html */
// The batteries Elysia app (../elysia-batteries/server.tsx) with the security Fast has by
// default (security.ts): PRD-153's "equal security" comparison.
import { html } from "@elysiajs/html";
import { Elysia } from "elysia";

import {
  CORS_HEADERS,
  CORS_MAX_AGE,
  CORS_METHODS,
  CORS_ORIGIN,
  INTERNAL_BODY,
  INVALID_BODY,
  isEchoBody,
  log,
  requestId,
  serverTiming,
  UNAUTHORIZED_BODY,
  verifySession,
} from "../shared/batteries.ts";
import { JSON_BODY, PLAINTEXT, SSR_ITEMS, userBody } from "../shared/page.ts";
import { shell } from "./page.ts";
import { newNonce, pagePolicy, security } from "./security.ts";

function Items(): JSX.Element {
  return (
    <main>
      <h1>Items</h1>
      <ul>
        {SSR_ITEMS.map((item) => (
          <li data-id={item.id} safe>
            {item.name}
          </li>
        ))}
      </ul>
    </main>
  );
}

// onRequest runs before routing, so a preflight is answered for any path and the request
// id and start time exist for every later hook. Elysia hands every hook the same context
// object, which is where they are kept.
interface RequestState {
  requestId: string;
  startedAt: number;
}

const batteries = new Elysia({ name: "batteries" })
  .onRequest((context) => {
    const { request, set } = context;
    const state: RequestState = {
      requestId: requestId(request.headers.get("x-request-id")),
      startedAt: performance.now(),
    };
    Object.assign(context, state);
    set.headers["x-request-id"] = state.requestId;
    set.headers["access-control-allow-origin"] = CORS_ORIGIN;
    if (request.method !== "OPTIONS") return;
    set.headers["access-control-allow-methods"] = CORS_METHODS;
    set.headers["access-control-allow-headers"] = CORS_HEADERS;
    set.headers["access-control-max-age"] = CORS_MAX_AGE;
    set.headers["server-timing"] = serverTiming(state.startedAt);
    set.status = 204;
    return "";
  })
  .derive({ as: "global" }, (context) => {
    const { requestId: id, startedAt } = context as unknown as RequestState;
    return {
      requestId: id,
      startedAt,
      user: verifySession(context.cookie.sid?.value as string | undefined),
    };
  })
  .onAfterHandle({ as: "global" }, ({ set, startedAt }) => {
    set.headers["server-timing"] = serverTiming(startedAt);
  })
  .onError({ as: "global" }, (context) => {
    const { startedAt } = context as unknown as RequestState;
    context.set.headers["server-timing"] = serverTiming(startedAt);
    if (context.code === "NOT_FOUND") return;
    // A body that is not JSON fails the same shape check as one that is the wrong JSON.
    if (context.code === "PARSE") return context.status(400, INVALID_BODY);
    return context.status(500, INTERNAL_BODY);
  })
  .onAfterResponse({ as: "global" }, (context) => {
    const { requestId: id, startedAt } = context as unknown as RequestState;
    log({
      method: context.request.method,
      path: context.path,
      status: typeof context.set.status === "number" ? context.set.status : 200,
      ms: performance.now() - startedAt,
      id,
    });
  });

new Elysia()
  .use(html())
  .use(security)
  .use(batteries)
  .get("/plaintext", () => PLAINTEXT)
  .get("/json", () => JSON_BODY)
  .get("/users/:id", ({ params }) => userBody(params.id))
  .post("/echo", ({ body }) => body, {
    beforeHandle: ({ body, status }) => {
      if (!isEchoBody(body)) return status(400, INVALID_BODY);
    },
  })
  .get("/ssr", ({ html: render, set }) => {
    const nonce = newNonce();
    set.headers["content-security-policy"] = pagePolicy(nonce);
    const { head, tail } = shell(nonce, true);
    return render(head + Items() + tail);
  })
  .get("/me", ({ user, status }) => {
    if (user === null) return status(401, UNAUTHORIZED_BODY);
    return { id: user.id, name: user.name };
  })
  .get("/boom", () => {
    throw new Error("boom");
  })
  .listen(Number(process.env.PORT ?? 3000));
