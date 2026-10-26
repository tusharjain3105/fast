// Mail (PRD-151 FR5): what devMail.send() caught under `fast dev`, newest first, each
// linked to the run whose effect sent it.

import { compute, For, Show, state } from "@fast/core";

import { openRun } from "./flows";
import { activeView, ago, getJson, postJson, view } from "./shared";

interface MailRecord {
  id: string;
  to: readonly string[];
  subject: string;
  text: string | null;
  html: string | null;
  at: number;
  runId: string | null;
  flow: string | null;
  effect: string | null;
}

const POLL_MS = 3000;

const messages = state<MailRecord[] | null>(null);
const picked = state<string | null>(null);
const showHtml = state(true);

async function loadMail(): Promise<void> {
  try {
    const next = await getJson<MailRecord[]>("/api/mail");
    if (JSON.stringify(next) !== JSON.stringify(messages.value)) messages.value = next;
  } catch {
    // The panel went away or the server restarted; the next poll tries again.
  }
}

setInterval(() => {
  if (activeView.value === "mail" && !document.hidden) void loadMail();
}, POLL_MS);

const current = compute((): MailRecord | null => {
  const list = messages.value ?? [];
  return list.find((m) => m.id === picked.value) ?? list[0] ?? null;
});

async function clearAll(): Promise<void> {
  await postJson("/api/mail/clear");
  picked.value = null;
  await loadMail();
}

function Body({ mail }: { mail: MailRecord }): Node {
  if (mail.html === null)
    return (<pre className="code sunk mail-text">{mail.text ?? ""}</pre>) as Node;
  const frame = document.createElement("iframe");
  // No scripts, no same origin: caught HTML is shown, never run.
  frame.setAttribute("sandbox", "");
  frame.setAttribute("title", "HTML body");
  frame.className = "mail-html";
  frame.srcdoc = mail.html;
  if (mail.text === null) return frame;
  return (
    <div className="section">
      <div className="tabs" role="tablist" aria-label="Body">
        <button
          type="button"
          role="tab"
          aria-selected={compute(() => (showHtml.value ? "true" : "false"))}
          onClick={() => (showHtml.value = true)}
        >
          HTML
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={compute(() => (showHtml.value ? "false" : "true"))}
          onClick={() => (showHtml.value = false)}
        >
          Text
        </button>
      </div>
      <Show when={showHtml} fallback={<pre className="code sunk mail-text">{mail.text}</pre>}>
        {frame}
      </Show>
    </div>
  ) as Node;
}

function Message({ mail }: { mail: MailRecord }): Node {
  return (
    <section className="card" aria-label="Message">
      <div className="card-head">
        <span className="label">{mail.subject}</span>
        <span className="muted">{new Date(mail.at).toLocaleString()}</span>
      </div>
      <div className="card-body">
        <div className="kv">
          <span>To</span>
          <span>{mail.to.join(", ")}</span>
          <span>Sent by</span>
          <span>
            {mail.runId === null
              ? "code outside a flow effect"
              : ((
                  <button
                    type="button"
                    className="link-btn mono"
                    onClick={() => openRun(mail.runId as string)}
                  >
                    {`${mail.runId} (${mail.flow ?? "?"}, ${mail.effect ?? "?"}())`}
                  </button>
                ) as Node)}
          </span>
        </div>
        <Body mail={mail} />
      </div>
    </section>
  ) as Node;
}

export function MailView(): Node {
  void loadMail();
  return (
    <div className="layout">
      <aside className="rail" aria-label="Caught mail">
        <span className="eyebrow">Caught mail, newest first</span>
        <div className="rail-list">
          <For each={compute(() => messages.value ?? [])}>
            {(m: MailRecord) =>
              (
                <button
                  type="button"
                  key={m.id}
                  className="list-item mail-item"
                  aria-pressed={compute(() => Boolean(current.value?.id === m.id))}
                  onClick={() => (picked.value = m.id)}
                >
                  <span className="trunc mail-subject">{m.subject}</span>
                  <span className="meta trunc">{`${m.to.join(", ")} · ${ago(m.at)}`}</span>
                </button>
              ) as Node
            }
          </For>
        </div>
        <Show when={compute(() => (messages.value?.length ?? 0) > 0)}>
          <button type="button" className="btn mail-clear" onClick={() => void clearAll()}>
            Clear all
          </button>
        </Show>
      </aside>
      <main className="content" aria-label="Mail">
        <div className="head">
          <div className="head-text">
            <h1 className="title">Mail</h1>
            <p className="subtitle">
              What devMail.send() caught in this dev server. Nothing here was delivered.
            </p>
          </div>
        </div>
        {view(
          () => current.value,
          (mail) =>
            mail === null
              ? ((
                  <div className="empty">
                    <strong>
                      {compute(() => (messages.value === null ? "Loading…" : "No mail caught yet"))}
                    </strong>
                    {
                      "Call devMail.send({ to, subject, text }) from an effect and the message shows here."
                    }
                  </div>
                ) as Node)
              : ((<Message mail={mail} />) as Node),
        )}
      </main>
    </div>
  ) as Node;
}
