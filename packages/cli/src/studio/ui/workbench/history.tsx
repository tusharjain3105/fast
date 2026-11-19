// History (PRD-154 step 4, History.dc.html): every commit of the app's branch, Studio's and the
// person's own, and its build branches. A commit's files with who wrote them; Preview here runs
// that commit beside the app, Undo only this reverts it, Rewind to here restores the app as it
// was. Each is a new commit after a checkpoint, so nothing in the history is ever rewritten.

import { compute, state } from "@fast/core";

import type { HistoryEntry } from "../../build-git";
import { ago, view } from "../shared";
import { frameOrigin } from "./frame-message";
import { type GitInfo, initGit, preview, type PreviewStatus } from "./state";

interface HistoryBody {
  entries: HistoryEntry[];
  branches: { branch: string; sha: string; at: string }[];
  git: GitInfo;
  pending: number;
  preview: PreviewStatus | null;
}

interface CommitFile {
  path: string;
  added: number;
  removed: number;
  by: "fast" | "claude" | "you";
}

const history = state<HistoryBody | null>(null);
const selected = state<string | null>(null);
const files = state<CommitFile[] | null>(null);
const historyError = state<string | null>(null);
const acting = state(false);

async function loadHistory(): Promise<void> {
  try {
    const body = (await (await fetch("/api/history")).json()) as HistoryBody;
    history.value = body;
    preview.value = body.preview;
    const keep = body.entries.some((e) => Object.is(e.sha, selected.value));
    if (!keep) await select(body.entries[0]?.sha ?? null);
  } catch (error) {
    historyError.value = error instanceof Error ? error.message : String(error);
  }
}

async function select(sha: string | null): Promise<void> {
  selected.value = sha;
  files.value = null;
  if (sha === null) return;
  const body = (await (await fetch(`/api/history/files?sha=${sha}`)).json()) as {
    ok: boolean;
    files?: CommitFile[];
  };
  if (Object.is(selected.value, sha)) files.value = body.files ?? [];
}

async function act(path: string, sha: string, question: string | null): Promise<void> {
  if (question !== null && !confirm(question)) return;
  acting.value = true;
  historyError.value = null;
  try {
    const res = await fetch(`/api/history/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sha }),
    });
    const body = (await res.json()) as { ok: boolean; error?: string; preview?: PreviewStatus };
    if (!body.ok) historyError.value = body.error ?? `Studio answered ${res.status}`;
    if (body.preview !== undefined) preview.value = body.preview;
    if (path !== "preview" && path !== "preview/stop") await loadHistory();
  } finally {
    acting.value = false;
  }
}

/** A commit subject as a person reads it. */
export function describeSubject(subject: string): string {
  const before = /^fast studio: checkpoint before "(.*)"$/.exec(subject);
  if (before !== null) return `Before "${before[1]}"`;
  const built = /^fast studio: build "(.*)"$/.exec(subject);
  if (built !== null) return built[1] ?? subject;
  const kept = /^fast studio: keep (\S+)$/.exec(subject);
  if (kept !== null) return `Build kept, merged from ${kept[1]}`;
  const undone = /^fast studio: undo only (\w+) "(.*)"$/.exec(subject);
  if (undone !== null) return `Undid "${undone[2]}"`;
  const moved = /^fast studio: checkpoint (rewind|undo) to (\w+)$/.exec(subject);
  if (moved !== null) return `${moved[1] === "rewind" ? "Rewound" : "Undone"} to ${moved[2]}`;
  return subject.replace(/^fast studio: checkpoint\s*/, "") || "Checkpoint";
}

const BY: Record<CommitFile["by"], string> = { fast: "Fast tool", claude: "Claude", you: "you" };

function EntryList(body: HistoryBody): Node {
  return (
    <section className="hs-list" aria-label="Checkpoints">
      <h1>History</h1>
      {body.pending === 0
        ? ""
        : ((
            <p className="bs-note">{`${body.pending} file${body.pending === 1 ? "" : "s"} changed since the last commit; Studio saves them before any action here.`}</p>
          ) as Node)}
      {body.entries.length === 0 ? ((<p>No commits yet.</p>) as Node) : ""}
      <ol>
        {body.entries.map(
          (entry, index) =>
            (
              <li>
                <button
                  type="button"
                  className="hs-entry"
                  aria-current={compute(() =>
                    Object.is(selected.value, entry.sha) ? "true" : "false",
                  )}
                  onClick={() => void select(entry.sha)}
                >
                  <span
                    className="hs-dot"
                    data-kind={entry.merge ? "kept" : index === 0 ? "now" : entry.by}
                    aria-hidden="true"
                  />
                  <span className="hs-entry-text">
                    <span className="hs-subject">{describeSubject(entry.subject)}</span>
                    <span className="hs-meta">
                      {`${entry.by === "studio" ? "Studio" : "you"} · ${entry.files} file${entry.files === 1 ? "" : "s"} · ${ago(Date.parse(entry.at))}${index === 0 ? " · now" : ""}`}
                    </span>
                  </span>
                </button>
              </li>
            ) as Node,
        )}
      </ol>
      {body.branches.length === 0
        ? ""
        : ((
            <div className="hs-branches" role="region" aria-label="Build branches">
              <h2>Build branches</h2>
              <ul>
                {body.branches.map(
                  (b) =>
                    (
                      <li className="mono">{`${b.branch} · ${b.sha.slice(0, 7)} · ${ago(Date.parse(b.at))}`}</li>
                    ) as Node,
                )}
              </ul>
            </div>
          ) as Node)}
    </section>
  ) as Node;
}

function Detail(): Node {
  return view(
    () => [history.value, selected.value, files.value, acting.value, preview.value] as const,
    ([body, sha, list, busy, running]) => {
      const entry = body?.entries.find((e) => Object.is(e.sha, sha)) ?? null;
      if (entry === null) return (<main className="hs-detail" aria-label="Checkpoint" />) as Node;
      const first = body?.entries.at(-1)?.sha === entry.sha;
      const previewing = running !== null && Object.is(running.sha, entry.sha);
      return (
        <main className="hs-detail" aria-label="Checkpoint">
          <div className="hs-detail-head">
            <div>
              <h2>{describeSubject(entry.subject)}</h2>
              <span className="hs-meta">{`${entry.files} file${entry.files === 1 ? "" : "s"} · ${entry.sha.slice(0, 7)} · ${new Date(entry.at).toLocaleString()}`}</span>
            </div>
            <div className="wb-row">
              <button
                type="button"
                className="wb-btn"
                disabled={busy}
                onClick={() => void act(previewing ? "preview/stop" : "preview", entry.sha, null)}
              >
                {previewing ? "Stop the preview" : "Preview here"}
              </button>
              <button
                type="button"
                className="wb-btn"
                disabled={busy || entry.merge || first}
                onClick={() =>
                  void act(
                    "undo",
                    entry.sha,
                    "Undo only this change? Later changes stay; Studio saves a checkpoint first.",
                  )
                }
              >
                Undo only this
              </button>
              <button
                type="button"
                className="wb-btn wb-btn-primary"
                disabled={busy}
                onClick={() =>
                  void act(
                    "rewind",
                    entry.sha,
                    "Rewind the app to here? It is saved as a new commit; nothing later is lost.",
                  )
                }
              >
                Rewind to here
              </button>
            </div>
          </div>
          {list === null
            ? ((<p className="bs-note">Reading the files</p>) as Node)
            : ((
                <ul className="hs-files" aria-label="Files">
                  {list.map(
                    (file) =>
                      (
                        <li>
                          <span className="mono">{file.path}</span>
                          <span
                            className="wb-by"
                            data-by={
                              file.by === "claude" ? "claude" : file.by === "fast" ? "fast" : "you"
                            }
                          >
                            {`${BY[file.by]} +${file.added}${file.removed > 0 ? ` −${file.removed}` : ""}`}
                          </span>
                        </li>
                      ) as Node,
                  )}
                </ul>
              ) as Node)}
          {running === null || !previewing
            ? ""
            : running.url === null
              ? ((
                  <p className="bs-note" role="status">
                    Starting the preview
                  </p>
                ) as Node)
              : ((
                  <div className="wb-frame hs-preview">
                    <iframe
                      title={`The app at ${entry.sha.slice(0, 7)}`}
                      sandbox="allow-scripts allow-same-origin allow-forms"
                      src={`${frameOrigin(running.url, location.hostname)}/`}
                    />
                  </div>
                ) as Node)}
          <p className="hs-explain">
            Every change is a git commit on your machine, including edits you make outside Studio.
            "Undo only this" reverts one change and keeps the later ones; "Rewind to here" puts the
            app back as it was, as a new commit. Neither rewrites history.
          </p>
        </main>
      ) as Node;
    },
  ) as unknown as Node;
}

export function HistoryArea(): Node {
  void loadHistory();
  return (
    <div className="hs" role="region" aria-label="History">
      {view(
        () => [history.value, historyError.value] as const,
        ([body, error]) => {
          if (body === null)
            return (<p className="hs-loading">{error ?? "Loading the history"}</p>) as Node;
          if (!body.git.repo) {
            return (
              <div className="hs-loading wb-row">
                <p>This app is not a git repository, so there is no history.</p>
                <button
                  type="button"
                  className="wb-btn"
                  onClick={() => void initGit().then(loadHistory)}
                >
                  Set up git
                </button>
              </div>
            ) as Node;
          }
          return (
            <div className="hs-body">
              {EntryList(body as HistoryBody)}
              <Detail />
              {error === null
                ? ""
                : ((
                    <p className="wb-error" role="alert">
                      {error}
                    </p>
                  ) as Node)}
            </div>
          ) as Node;
        },
      )}
    </div>
  ) as Node;
}
