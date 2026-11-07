// Inspect, History, and the areas still to come (PRD-154 step 2). Inspect is Studio 2's
// Requests view as it is, reading the dev server's traces through Studio, plus a button that
// asks Claude to explain the selected trace.

import { compute } from "@fast/core";

import { RequestsView } from "../requests";
import { ms, selectedTraceId, type Trace, traceLabel, traces, view } from "../shared";
import {
  availability,
  draft,
  git,
  history,
  initGit,
  loadHistory,
  pendingContext,
  running,
  sendPrompt,
  setSize,
} from "./state";

const selectedTrace = compute((): Trace | null => {
  const list = traces.value;
  const id = selectedTraceId.value;
  return list.find((t) => Object.is(t.id, id)) ?? list.at(-1) ?? null;
});

function traceContext(trace: Trace): string {
  const spans = trace.spans.map((span) => ({
    name: span.name,
    kind: span.kind,
    startMs: Number(span.startMs.toFixed(2)),
    durationMs: Number(span.durationMs.toFixed(2)),
  }));
  return [
    `Explaining trace ${traceLabel(trace)} (id ${trace.id}): status ${trace.status}, ${ms(trace.durationMs)}.`,
    "Spans, timings only:",
    JSON.stringify(spans),
  ].join("\n");
}

async function explain(trace: Trace): Promise<void> {
  pendingContext.value = { label: `Trace ${traceLabel(trace)}`, text: traceContext(trace) };
  draft.value = "Explain this trace: where the time goes, and what would make it faster or fix it.";
  setSize("side");
  await sendPrompt();
}

export function InspectArea(): Node {
  return (
    <div className="wb-area" role="region" aria-label="Inspect">
      <div className="wb-inspect-actions">
        {view(
          () =>
            [selectedTrace.value, availability.value?.state === "ready", running.value] as const,
          ([trace, ready, busy]) =>
            (
              <button
                type="button"
                className="wb-btn wb-btn-primary"
                disabled={trace === null || !ready || busy}
                onClick={() => (trace === null ? undefined : void explain(trace))}
              >
                Explain this trace
              </button>
            ) as Node,
        )}
        <span>Traces record timings only, never values. Bodies stay on this machine.</span>
      </div>
      <RequestsView />
    </div>
  ) as Node;
}

export function HistoryArea(): Node {
  void loadHistory();
  return (
    <main className="wb-soon" aria-label="History">
      <h1>History</h1>
      <p>
        Studio saves a git checkpoint of the app before each Claude message and before each undo.
        Rewinding to any of them, and the branch review, come in a later step.
      </p>
      {view(
        () => [history.value, git.value] as const,
        ([list, info]) => {
          if (info !== null && !info.repo) {
            return (
              <div className="wb-row">
                <p>This app is not a git repository, so there are no checkpoints.</p>
                <button type="button" className="wb-btn" onClick={() => void initGit()}>
                  Set up git
                </button>
              </div>
            ) as Node;
          }
          if (list === null) return (<p>Loading checkpoints</p>) as Node;
          if (list.length === 0) return (<p>No checkpoints yet.</p>) as Node;
          return (
            <ul className="wb-history" aria-label="Checkpoints">
              {list.map(
                (entry) =>
                  (
                    <li>
                      <span>
                        {entry.subject.replace(/^fast studio: checkpoint\s*/, "") || "checkpoint"}
                      </span>
                      <span className="mono" style="color: var(--wb-muted)">
                        {`${entry.sha.slice(0, 7)} · ${new Date(entry.at).toLocaleString()}`}
                      </span>
                    </li>
                  ) as Node,
              )}
            </ul>
          ) as Node;
        },
      )}
    </main>
  ) as Node;
}

const COMING: Record<string, { title: string; body: string; items: string[] }> = {
  map: {
    title: "Map",
    body: "Every page, route, layout and middleware of the app, grouped by surface, with who can see each.",
    items: [
      "Routes builder: add a page, API, layout or middleware as a form",
      "Pages by role and render mode",
      "Click a route to open it in the App",
    ],
  },
  data: {
    title: "Data",
    body: "The app's entities, fields and relations, edited as code.",
    items: [
      "Entities and their fields from db/index.ts",
      "Migrations, run and rolled back from here",
      "Rows, browsed and edited in development",
    ],
  },
  flows: {
    title: "Flows",
    body: "The app's flows as diagrams, with their runs.",
    items: [
      "States and transitions of each flow",
      "Runs in development, advanced by hand",
      "Add a flow with Fast's add_flow tool",
    ],
  },
  settings: {
    title: "Settings",
    body: "Project settings: the same questions as onboarding, re-runnable, written as a diff.",
    items: [
      "App, SEO, auth and deploy blocks of fast.config.ts",
      "Turn a capability on later and review the code it writes",
      "Describe the app again and get only the difference",
    ],
  },
};

export function ComingArea({ id }: { id: string }): Node {
  const area = COMING[id] ?? { title: id, body: "", items: [] };
  return (
    <main className="wb-soon" aria-label={area.title}>
      <h1>{area.title}</h1>
      <p>{area.body}</p>
      <p>Coming in a later step of the Studio series:</p>
      <ul>{area.items.map((item) => (<li>{item}</li>) as Node)}</ul>
      <p>Until then, ask Claude: it reads the same app through Fast's tools.</p>
    </main>
  ) as Node;
}
