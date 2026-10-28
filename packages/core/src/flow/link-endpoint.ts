// PRD-150 FR6: GET and POST /_fast/link/<token>, where an email link lands.
//
// A GET never applies anything: mail scanners open links before people do. It shows a
// page with one button (or, on another device, a code to type, or Yes and No), and the
// button posts. The event id comes from the token, so a second click replays the first
// result. Used and expired links get a page that says so, never a bare 404. Fast's pages
// are plain; an app replaces them with `routes/_flow-link.tsx` (`renderPage`).

import { escapeAttr, escapeHtml } from "../dom/escape";
import { type FastServerContext, serverStorage } from "../server/context";
import { CSRF_FIELD, csrfToken } from "../server/csrf";
import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { type FlowEndpointOptions, inFlowContext, passesCsrf } from "./endpoint";
import { defaultFlowEngine } from "./engine";
import { seeOther } from "./forms";
import {
  FLOW_LINK_PATH,
  hashHandoffSecret,
  hashLinkToken,
  isLinkToken,
  linkCode,
  linkEventId,
  newHandoffSecret,
} from "./link";
import { flowCookieFor, isThenable, pageUserKey, viewOf, visitorRunOf } from "./page";
import { lookupFlow } from "./registry";
import type { FlowStore, LinkRecord, RunRecord } from "./store";
import type { AnyFlow, CompiledFlow } from "./types";

/** Which page a link shows. */
export type FlowLinkKind = "confirm" | "used" | "expired" | "code" | "approve";

/** What `routes/_flow-link.tsx` receives, and what Fast's own page is drawn from. */
export interface FlowLinkPageProps {
  readonly kind: FlowLinkKind;
  /** The page's heading and document title. */
  readonly title: string;
  /** One sentence saying what happened or what to do. */
  readonly message: string;
  /**
   * `confirm` and `approve`: where the form posts (`method="post"`). `used` and
   * `expired`: the flow's page, to start again on this device.
   */
  readonly action: string;
  /** The hidden field a posting form carries; null on pages without a form. */
  readonly csrf: { readonly name: string; readonly value: string } | null;
  /** `approve`: the browser and system that asked, from its User-Agent. */
  readonly device: string | null;
  /** `approve`: when the run asked (epoch ms). */
  readonly time: number | null;
  /** `approve`: the flow view's `place`, when it gives one. Fast looks up nothing. */
  readonly place: string | null;
  /** `code`: the 6 digits to type on the device that started. */
  readonly code: string | null;
  /** The flow view's `identifier`, when it gives one: who the link was for. */
  readonly identifier: string | null;
}

/** The field an approve page's two buttons send: `yes` or `no`. */
export const LINK_ANSWER_FIELD = "approved";

export interface FlowLinkOptions extends FlowEndpointOptions {
  /** The app's `routes/_flow-link.tsx`, rendered to markup; null keeps Fast's own page. */
  readonly renderPage?: (
    props: FlowLinkPageProps,
  ) => string | null | undefined | Promise<string | null | undefined>;
}

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  // The token is in the URL: no page this one links to may learn it.
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
};

/** The token a pathname names, or null for any other path. */
export function parseFlowLinkPath(pathname: string): string | null {
  if (!pathname.startsWith(`${FLOW_LINK_PATH}/`)) return null;
  const rest = pathname.slice(FLOW_LINK_PATH.length + 1);
  return rest.includes("/") ? null : rest;
}

function stringField(view: unknown, field: string): string | null {
  if (typeof view !== "object" || Object.is(view, null)) return null;
  const value = (view as Record<string, unknown>)[field];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function base(kind: FlowLinkKind, action: string): FlowLinkPageProps {
  return {
    kind,
    title: "",
    message: "",
    action,
    csrf: null,
    device: null,
    time: null,
    place: null,
    code: null,
    identifier: null,
  };
}

function formatTime(time: number): string {
  return new Date(time).toUTCString();
}

function button(label: string, extra = ""): string {
  return `<button type="submit"${extra}>${escapeHtml(label)}</button>`;
}

/** Fast's own page: plain, one heading, the text, and the form or link it needs. */
export function defaultLinkPage(props: FlowLinkPageProps): string {
  const parts = [`<h1>${escapeHtml(props.title)}</h1>`, `<p>${escapeHtml(props.message)}</p>`];
  if (props.identifier) parts.push(`<p>For <strong>${escapeHtml(props.identifier)}</strong></p>`);
  if (Object.is(props.kind, "approve")) {
    const rows: string[] = [];
    if (props.device) rows.push(`<dt>Device</dt><dd>${escapeHtml(props.device)}</dd>`);
    if (!Object.is(props.time, null)) {
      const iso = new Date(props.time as number).toISOString();
      rows.push(
        `<dt>Time</dt><dd><time datetime="${iso}">${escapeHtml(formatTime(props.time as number))}</time></dd>`,
      );
    }
    if (props.place) rows.push(`<dt>Place</dt><dd>${escapeHtml(props.place)}</dd>`);
    if (rows.length > 0) parts.push(`<dl>${rows.join("")}</dl>`);
  }
  if (Object.is(props.kind, "code") && props.code) {
    parts.push(`<p><output aria-label="Code">${escapeHtml(props.code)}</output></p>`);
  }
  const hidden = props.csrf
    ? `<input type="hidden" name="${escapeAttr(props.csrf.name)}" value="${escapeAttr(props.csrf.value)}">`
    : "";
  if (Object.is(props.kind, "confirm")) {
    parts.push(
      `<form method="post" action="${escapeAttr(props.action)}">${hidden}${button("Continue")}</form>`,
    );
  } else if (Object.is(props.kind, "approve")) {
    parts.push(
      `<form method="post" action="${escapeAttr(props.action)}">${hidden}` +
        button("Yes, it was me", ` name="${LINK_ANSWER_FIELD}" value="yes"`) +
        " " +
        button("No, secure my account", ` name="${LINK_ANSWER_FIELD}" value="no"`) +
        "</form>",
    );
  } else if (Object.is(props.kind, "expired") || Object.is(props.kind, "used")) {
    const label = Object.is(props.kind, "expired") ? "Start again on this device" : "Continue";
    parts.push(`<p><a href="${escapeAttr(props.action)}">${label}</a></p>`);
  }
  return `<main>${parts.join("\n")}</main>`;
}

function documentOf(props: FlowLinkPageProps, body: string): string {
  if (/^\s*<!doctype/i.test(body)) return body;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${escapeHtml(props.title)}</title></head>` +
    `<body>${body}</body></html>`
  );
}

async function respond(
  props: FlowLinkPageProps,
  status: number,
  options: FlowLinkOptions,
): Promise<Response> {
  const custom = options.renderPage ? await options.renderPage(props) : null;
  const body = typeof custom === "string" ? custom : defaultLinkPage(props);
  return new Response(documentOf(props, body), { status, headers: HEADERS });
}

/** What the link shows once used: the first result again, or that it no longer works. */
function usedProps(link: LinkRecord, view: unknown): { props: FlowLinkPageProps; status: number } {
  const identifier = stringField(view, "identifier");
  if (Object.is(link.usedBy, "burned") || Object.is(link.result?.applied, false)) {
    return {
      status: 410,
      props: {
        ...base("expired", link.page),
        title: "This link no longer works",
        message: Object.is(link.usedBy, "burned")
          ? "Too many wrong codes were typed for it. Start again on this device."
          : "It was for a step that has passed. Start again on this device.",
        identifier,
      },
    };
  }
  const approved = link.result?.approved;
  const message = Object.is(approved, true)
    ? "You already used this link: you confirmed it was you."
    : Object.is(approved, false)
      ? "You already used this link: you told us it was not you."
      : "You already used this link.";
  return {
    status: 200,
    props: { ...base("used", link.page), title: "Link already used", message, identifier },
  };
}

function expiredProps(page: string, identifier: string | null): FlowLinkPageProps {
  return {
    ...base("expired", page),
    title: "This link has expired",
    message: "Links work for a short time only. Start again on this device.",
    identifier,
  };
}

interface Opened {
  readonly link: LinkRecord;
  readonly token: string;
  readonly definition: AnyFlow;
  readonly run: RunRecord;
}

// The link and its run, or why there is nothing to apply.
function openLink(
  store: FlowStore,
  token: string | null,
  lookup: (name: string) => AnyFlow | null,
):
  | { readonly kind: "open"; readonly opened: Opened }
  | { readonly kind: "gone"; readonly link: LinkRecord | null } {
  if (!isLinkToken(token)) return { kind: "gone", link: null };
  const link = store.getLink(hashLinkToken(token));
  if (!link) return { kind: "gone", link: null };
  const definition = lookup(link.flow);
  const run = store.getRun(link.runId);
  if (!definition || !run || !Object.is(run.erasedAt, null)) return { kind: "gone", link };
  return { kind: "open", opened: { link, token, definition, run } };
}

function viewOfRun(flow: CompiledFlow, run: RunRecord | null): unknown {
  if (!run || !Object.is(run.erasedAt, null)) return null;
  try {
    return viewOf(flow, run.data, run.state);
  } catch {
    return null;
  }
}

/** Whether this browser is the run's own: its cookie, its signed-in user, or access(). */
async function isSameBrowser(
  flow: CompiledFlow,
  store: FlowStore,
  run: RunRecord,
  context: FastServerContext,
): Promise<boolean> {
  if (Object.is(flow.per, "visitor")) {
    const cookie = context.cookies.get(flowCookieFor(flow.name, context.request).name);
    const reached = visitorRunOf(store, flow.name, cookie);
    return Object.is(reached.run?.id, run.id) && !reached.handedOff;
  }
  if (Object.is(flow.per, "user")) return Object.is(pageUserKey(context), run.key);
  if (!flow.access) return false;
  let allowed = (flow.access as (args: { data: unknown; session: unknown }) => unknown)({
    data: run.data,
    session: context.session,
  });
  if (isThenable(allowed)) allowed = await allowed;
  return Object.is(allowed, true);
}

/** Where the person lands after the link applied: a final state's redirect, else the flow's page. */
function landing(flow: CompiledFlow, state: string, page: string): string {
  const shown = flow.states[state];
  return shown?.final && shown.redirect?.startsWith("/") ? shown.redirect : page;
}

/** What `/_fast/link/<token>` answers. */
export async function handleFlowLink(
  request: Request,
  options: FlowLinkOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const token = parseFlowLinkPath(url.pathname);
  const method = request.method.toUpperCase();
  if (!Object.is(method, "GET") && !Object.is(method, "HEAD") && !Object.is(method, "POST")) {
    return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  }
  const engine = options.engine?.() ?? defaultFlowEngine();
  const lookup = options.lookup ?? lookupFlow;
  const store = await engine.store();
  const found = openLink(store, token, lookup);
  const definition = Object.is(found.kind, "open")
    ? (found as { opened: Opened }).opened.definition
    : null;

  const invoke = async (): Promise<Response> => {
    try {
      if (Object.is(method, "POST") && !(await passesCsrf(request, options))) {
        return respond(
          {
            ...base("expired", url.pathname),
            title: "This page expired",
            message: "Open the link from your email again.",
          },
          403,
          options,
        );
      }
      const now = engine.now();
      if (Object.is(found.kind, "gone")) {
        const link = (found as { link: LinkRecord | null }).link;
        const flow = link ? lookup(link.flow)?._compiled : undefined;
        const identifier =
          link && flow
            ? stringField(viewOfRun(flow, store.getRun(link.runId)), "identifier")
            : null;
        return respond(expiredProps(link?.page ?? "/", identifier), 410, options);
      }
      const { link, run } = (found as { opened: Opened }).opened;
      const flow = (definition as AnyFlow)._compiled;
      const view = viewOfRun(flow, run);
      if (!Object.is(link.usedAt, null)) {
        if (Object.is(method, "POST")) return seeOther(url.pathname);
        const used = usedProps(link, view);
        return respond(used.props, used.status, options);
      }
      if (now >= link.expiresAt) {
        if (Object.is(method, "POST")) return seeOther(url.pathname);
        return respond(expiredProps(link.page, stringField(view, "identifier")), 410, options);
      }
      const context = serverStorage.getStore() as FastServerContext;
      const same = await isSameBrowser(flow, store, run, context);
      if (Object.is(method, "POST")) {
        return apply((found as { opened: Opened }).opened, same, request, context, url, options);
      }
      const identifier = stringField(view, "identifier");
      if (!same && Object.is(link.mode, "code")) {
        const minutes = Math.max(1, Math.ceil((link.expiresAt - now) / 60_000));
        return respond(
          {
            ...base("code", link.page),
            title: "Your code",
            message: `Type this code on the device where you started. It works for ${minutes} more minute${minutes === 1 ? "" : "s"}.`,
            code: linkCode((found as { opened: Opened }).opened.token),
            identifier,
          },
          200,
          options,
        );
      }
      const csrf = { name: CSRF_FIELD, value: csrfToken() };
      if (!same && Object.is(link.mode, "approve")) {
        return respond(
          {
            ...base("approve", url.pathname),
            title: "Was this you?",
            message:
              "A device asked to continue. If it was not you, say so and we will secure your account.",
            csrf,
            device: link.device,
            time: link.createdAt,
            place: stringField(view, "place"),
            identifier,
          },
          200,
          options,
        );
      }
      return respond(
        {
          ...base("confirm", url.pathname),
          title: "Continue",
          message: "Press Continue to carry on.",
          csrf,
          identifier,
        },
        200,
        options,
      );
    } catch (error) {
      const describe = "flow link";
      const hide = options.hideErrors ?? hideErrorsByDefault();
      const requestId = hide ? newRequestId() : undefined;
      options.onError?.(describe, error, requestId);
      return new Response(GENERIC_ERROR_MESSAGE, { status: 500, headers: HEADERS });
    }
  };
  return inFlowContext(request, url, definition, options, invoke);
}

async function readAnswer(request: Request): Promise<boolean | null> {
  try {
    const fields = await request.formData();
    const value = fields.get(LINK_ANSWER_FIELD);
    if (Object.is(value, "yes")) return true;
    if (Object.is(value, "no")) return false;
  } catch {
    // No form: no answer.
  }
  return null;
}

async function apply(
  opened: Opened,
  same: boolean,
  request: Request,
  context: FastServerContext,
  url: URL,
  options: FlowLinkOptions,
): Promise<Response> {
  const { link, token, definition, run } = opened;
  const flow = definition._compiled;
  const engine = options.engine?.() ?? defaultFlowEngine();
  const store = await engine.store();
  const now = engine.now();
  // The code is typed on the starting device; this page only shows it.
  if (!same && Object.is(link.mode, "code")) return seeOther(url.pathname);
  let input: unknown;
  let approved: boolean | undefined;
  if (Object.is(link.mode, "approve")) {
    // 15b: in the run's own browser the link is Yes.
    const answer = same ? true : await readAnswer(request.clone());
    if (Object.is(answer, null)) return seeOther(url.pathname);
    approved = answer as boolean;
    input = { approved };
  }
  // Claimed before anything else: of two clicks at once only one goes on; the other is
  // shown the used page, with no cookie and no handoff of its own.
  if (!store.useLink(link.hash, now, same ? "same" : "other", null)) return seeOther(url.pathname);
  const answered = Object.is(approved, undefined) ? {} : { approved };
  // Another device continuing a visitor's run gets the run under a secret of its own, so the
  // device that started it (its plain cookie) can be told the run finished elsewhere.
  const moves = !same && Object.is(link.mode, "continue-here") && Object.is(flow.per, "visitor");
  const secret = moves ? newHandoffSecret() : null;
  const secretHash = secret ? hashHandoffSecret(run.id, secret) : null;
  if (secretHash) store.addHandoff(run.id, secretHash, now);
  let result: Awaited<ReturnType<typeof engine.send>>;
  try {
    result = await engine.send(definition, { id: run.id }, link.event, input, {
      eventId: linkEventId(token),
      sender: "server",
      actor: "link",
      request: context.request,
      session: context.session,
      page: link.page,
    });
  } catch (error) {
    if (secretHash) store.removeHandoff(run.id, secretHash);
    store.setLinkResult(link.hash, { state: run.state, applied: false, ...answered });
    throw error;
  }
  if (!result.applied && secretHash) store.removeHandoff(run.id, secretHash);
  store.setLinkResult(link.hash, { state: result.state, applied: result.applied, ...answered });
  if (!result.applied || (Object.is(link.mode, "approve") && !same)) return seeOther(url.pathname);
  if (secret) {
    const cookie = flowCookieFor(flow.name, context.request);
    context.cookies.set(cookie.name, `${run.id}.${secret}`, {
      httpOnly: true,
      secure: cookie.secure,
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(flow.retainMs / 1000),
    });
  }
  return seeOther(landing(flow, result.state, link.page));
}
