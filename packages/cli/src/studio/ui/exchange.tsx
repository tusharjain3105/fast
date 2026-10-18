// What a request sent and what came back, in full (PRD-83): every header with its
// value, the cookies, both bodies, and an rpc call's arguments and value decoded.

import { compute, state } from "@fast/core";

import { CopyIcon } from "./icons";
import { bytes, copyText, getJson, type Trace, view } from "./shared";

interface CapturedBody {
  text: string | null;
  bytes: number;
  truncated: boolean;
  contentType: string | null;
  binary: boolean;
}

export interface RequestDetails {
  request: {
    method: string;
    url: string;
    headers: readonly (readonly [string, string])[];
    cookies: readonly (readonly [string, string])[];
    body: CapturedBody | null;
  };
  response: {
    status: number;
    headers: readonly (readonly [string, string])[];
    body: CapturedBody | null;
  };
  rpc?: { args?: readonly unknown[]; value?: unknown; error?: string };
}

type Tab = { id: string; label: string; render: () => Node };

const cache = new Map<string, RequestDetails>();

/** The details of a trace. Captured just after the response, so retried briefly. */
export async function loadDetails(id: string): Promise<RequestDetails | null> {
  const hit = cache.get(id);
  if (hit !== undefined) return hit;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const details = await getJson<RequestDetails>(`/api/traces/${id}/details`);
      cache.set(id, details);
      return details;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return null;
}

function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? "undefined";
}

function CopyButton({ text, label }: { text: string; label: string }): Node {
  const copied = state(false);
  return (
    <button
      type="button"
      className="link-btn copy-btn"
      aria-label={label}
      onClick={async () => {
        if (await copyText(text)) {
          copied.value = true;
          setTimeout(() => (copied.value = false), 1500);
        }
      }}
    >
      <CopyIcon size={12} />
      {compute(() => (copied.value ? "Copied" : "Copy"))}
    </button>
  ) as Node;
}

function Pre({ text, copyLabel }: { text: string; copyLabel: string }): Node {
  return (
    <div className="exchange-pre">
      <CopyButton text={text} label={copyLabel} />
      <pre className="response-pre">{text}</pre>
    </div>
  ) as Node;
}

function BodyView({ body, label }: { body: CapturedBody | null; label: string }): Node {
  if (body === null || (body.bytes === 0 && !body.binary)) {
    return (<p className="prose exchange-empty">No body.</p>) as Node;
  }
  if (body.binary || body.text === null) {
    return (
      <p className="prose exchange-empty">
        {`Binary, ${bytes(body.bytes)}${body.contentType === null ? "" : `, ${body.contentType}`}. Not shown.`}
      </p>
    ) as Node;
  }
  return (
    <div>
      {body.truncated
        ? ((
            <p className="exchange-note">
              {`Showing the first ${bytes(body.bytes)}. The rest was not kept, or the stream was still open after 2 s.`}
            </p>
          ) as Node)
        : null}
      <Pre text={pretty(body.text)} copyLabel={`Copy ${label}`} />
    </div>
  ) as Node;
}

function HeaderList({
  headers,
  empty,
}: {
  headers: readonly (readonly [string, string])[];
  empty: string;
}): Node {
  if (headers.length === 0) return (<p className="prose exchange-empty">{empty}</p>) as Node;
  return (
    <div className="exchange-kv">
      {headers.map(
        ([name, value]) =>
          [
            (<span className="k">{name}</span>) as Node,
            (<span className="v">{value}</span>) as Node,
          ] as Node[],
      )}
    </div>
  ) as Node;
}

function TabbedCard({
  label,
  meta,
  tabs,
  initial,
}: {
  label: string;
  meta: string;
  tabs: Tab[];
  initial: string;
}): Node {
  const active = state(tabs.some((t) => t.id === initial) ? initial : (tabs[0]?.id ?? ""));
  return (
    <section className="card exchange-card" aria-label={label}>
      <div className="card-head" style="padding: 8px 10px 8px 14px">
        <div style="display: flex; align-items: baseline; gap: 10px; min-width: 0">
          <span className="label">{label}</span>
          <span className="mono muted trunc" style="font-size: 12px" title={meta}>
            {meta}
          </span>
        </div>
        <div className="tabs" role="tablist" aria-label={`${label} views`}>
          {tabs.map(
            (t) =>
              (
                <button
                  type="button"
                  role="tab"
                  aria-selected={compute(() => active.value === t.id)}
                  onClick={() => (active.value = t.id)}
                >
                  {t.label}
                </button>
              ) as Node,
          )}
        </div>
      </div>
      {view(
        () => active.value,
        (id) => tabs.find((t) => t.id === id)?.render() ?? null,
      )}
    </section>
  ) as Node;
}

function Cards({ details }: { details: RequestDetails }): Node {
  const { request, response, rpc } = details;
  const path = new URL(request.url).pathname + new URL(request.url).search;

  const requestTabs: Tab[] = [];
  if (rpc?.args !== undefined) {
    requestTabs.push({
      id: "args",
      label: "Arguments",
      render: () => (<Pre text={json(rpc.args)} copyLabel="Copy arguments" />) as Node,
    });
  }
  if (request.body !== null) {
    requestTabs.push({
      id: "body",
      label: rpc === undefined ? "Body" : "Raw body",
      render: () => (<BodyView body={request.body} label="request body" />) as Node,
    });
  }
  requestTabs.push({
    id: "headers",
    label: `Headers ${request.headers.length}`,
    render: () => (<HeaderList headers={request.headers} empty="No headers." />) as Node,
  });
  requestTabs.push({
    id: "cookies",
    label: `Cookies ${request.cookies.length}`,
    render: () => (<HeaderList headers={request.cookies} empty="No cookies were sent." />) as Node,
  });

  const responseTabs: Tab[] = [];
  if (rpc !== undefined && (rpc.value !== undefined || rpc.error !== undefined)) {
    responseTabs.push({
      id: "returned",
      label: rpc.error === undefined ? "Returned" : "Error",
      render: () =>
        (
          <Pre
            text={rpc.error === undefined ? json(rpc.value) : rpc.error}
            copyLabel="Copy returned value"
          />
        ) as Node,
    });
  }
  responseTabs.push({
    id: "body",
    label: rpc === undefined ? "Body" : "Raw body",
    render: () => (<BodyView body={response.body} label="response body" />) as Node,
  });
  responseTabs.push({
    id: "headers",
    label: `Headers ${response.headers.length}`,
    render: () => (<HeaderList headers={response.headers} empty="No headers." />) as Node,
  });

  return (
    <div className="pg-cards exchange">
      <TabbedCard
        label="Request"
        meta={`${request.method} ${path}`}
        tabs={requestTabs}
        initial={rpc?.args !== undefined ? "args" : request.body !== null ? "body" : "headers"}
      />
      <TabbedCard
        label="Response"
        meta={`${response.status}${response.body === null ? "" : ` · ${bytes(response.body.bytes)}${response.body.truncated ? "+" : ""}`}`}
        tabs={responseTabs}
        initial={rpc !== undefined ? "returned" : "body"}
      />
    </div>
  ) as Node;
}

export function Exchange({ trace }: { trace: Trace }): Node {
  const loaded = state<RequestDetails | null | "loading">("loading");
  void loadDetails(trace.id).then((d) => (loaded.value = d));
  return view(
    () => loaded.value,
    (d) => {
      if (d === "loading")
        return (<p className="prose">Reading what was sent and what came back…</p>) as Node;
      if (d === null) {
        return (
          <p className="prose">
            The full request and response are no longer kept. Studio holds the last 200.
          </p>
        ) as Node;
      }
      return (<Cards details={d} />) as Node;
    },
  ) as unknown as Node;
}
