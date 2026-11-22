// Onboarding (PRD-154 step 3, FR2 and FR6), shown instead of the workbench while the folder has
// no app: "What should we build?", then one conversation with Claude beside a live blueprint, or
// the question graph as a form ("Prefer forms?"). Build it checks the plan is complete and hands
// it to the build step, which comes next.

import { compute, state } from "@fast/core";

import { view } from "../shared";
import { backToBuild, build } from "../workbench/build-state";
import { LogoIcon, SendIcon } from "../workbench/icons";
import { backToSettings, settings } from "../workbench/settings-state";
import { availability } from "../workbench/state";
import { BlueprintPane, BlueprintPending, summaryOf } from "./blueprint";
import {
  type AnswerSource,
  type Question,
  QUESTION_GROUPS,
  QUESTIONS,
  resolveAnswers,
  visibleQuestions,
} from "./graph";
import type { PlanDoc, PlanDocQuestion } from "./plan";
import {
  act,
  actionError,
  answering,
  answerQuestion,
  attachFile,
  buildIt,
  buildResult,
  busy,
  description,
  likeSite,
  planNow,
  showSite,
  startPlanning,
} from "./state";

const EXAMPLES = [
  "Courses with paid lessons and progress",
  "A team workspace with roles and billing",
  "A community forum with voting",
  "An API for my mobile app",
];

function ErrorLine(): Node {
  return view(
    () => actionError.value,
    (error) =>
      error === null
        ? null
        : ((
            <p className="ob-error" role="alert">
              {error}
            </p>
          ) as Node),
  ) as unknown as Node;
}

function ClaudeStatus(): Node {
  return view(
    () => availability.value,
    (found) => {
      const tone = found === null ? "wait" : found.state === "ready" ? "ok" : "warn";
      const text =
        found === null
          ? "Looking for Claude Code"
          : found.state === "ready"
            ? "Claude Code connected, on this machine"
            : found.state === "missing"
              ? "Claude Code not found: Start opens the forms"
              : "Claude Code is not signed in: Start opens the forms";
      return (
        <span className="ob-status" data-tone={tone} role="status">
          <span className="ob-dot" aria-hidden="true" />
          {text}
        </span>
      ) as Node;
    },
  ) as unknown as Node;
}

// ---------------------------------------------------------------------------
// Start: what should we build?
// ---------------------------------------------------------------------------

let fileInput: HTMLInputElement | null = null;

function onFiles(event: Event): void {
  const input = event.currentTarget as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  void (async (): Promise<void> => {
    for (const file of files) await attachFile(file);
  })();
}

function onPromptKey(event: KeyboardEvent): void {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    void startPlanning();
  }
}

function Attached(): Node {
  return view(
    () => [planNow()?.attachments ?? [], showSite.value] as const,
    ([attachments, site]) => {
      if (attachments.length === 0 && !site) return null;
      return (
        <div className="ob-attached">
          {attachments.map(
            (a) =>
              (
                <span className="ob-attachment">
                  <span>{`${a.kind === "image" ? "Sketch" : "Spec"}: ${a.name}`}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${a.name}`}
                    onClick={() => void act("attachments/remove", { id: a.id })}
                  >
                    ×
                  </button>
                </span>
              ) as Node,
          )}
          {site
            ? ((
                <div className="ob-site">
                  <label for="ob-site">A site you like</label>
                  <input
                    id="ob-site"
                    type="url"
                    placeholder="https://"
                    spellcheck={false}
                    bind:value={likeSite}
                  />
                  <span className="ob-hint">
                    Studio does not open it; Claude gets the address as text.
                  </span>
                </div>
              ) as Node)
            : ""}
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function StartScreen(): Node {
  fileInput = (
    <input
      type="file"
      className="sr-only"
      tabindex="-1"
      aria-hidden="true"
      multiple
      accept=".md,.markdown,.txt,.json,.csv,.yaml,.yml,image/png,image/jpeg,image/gif,image/webp"
      onChange={onFiles}
    />
  ) as HTMLInputElement;
  return (
    <div className="ob ob-start">
      <header className="ob-start-head">
        <div className="ob-brand">
          <LogoIcon />
          <span>Fast Studio</span>
        </div>
        <ClaudeStatus />
      </header>
      <main className="ob-start-main">
        {view(
          () => planNow()?.note ?? null,
          (note) => (note === null ? null : ((<p className="ob-note">{note}</p>) as Node)),
        )}
        <h1>What should we build?</h1>
        <form
          className="ob-prompt"
          aria-label="Describe your app"
          onSubmit={(event: Event) => {
            event.preventDefault();
            void startPlanning();
          }}
        >
          <label for="ob-prompt" className="sr-only">
            Describe your app
          </label>
          <textarea
            id="ob-prompt"
            rows={4}
            placeholder="A marketplace for trading collectibles and rare vintage items, with live bidding."
            bind:value={description}
            onKeyDown={onPromptKey}
          />
          <Attached />
          <div className="ob-prompt-bar">
            <div className="ob-row">
              {fileInput}
              <button
                type="button"
                className="ob-tool"
                aria-label="Attach a sketch, screenshot or spec"
                onClick={() => fileInput?.click()}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="m21 12-8.5 8.5a5 5 0 0 1-7-7L14 5a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 8" />
                </svg>
                Sketch or spec
              </button>
              <button
                type="button"
                className="ob-tool"
                aria-label="Start from a site you like"
                aria-pressed={compute(() => (showSite.value ? "true" : "false"))}
                onClick={() => {
                  showSite.value = !showSite.value;
                  if (showSite.value)
                    queueMicrotask(() => document.getElementById("ob-site")?.focus());
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                </svg>
                Like this site
              </button>
            </div>
            <button
              type="submit"
              className="ob-go"
              aria-label="Start building"
              disabled={compute(
                () =>
                  busy.value ||
                  (description.value.trim() === "" && (planNow()?.attachments.length ?? 0) === 0),
              )}
            >
              Start
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>
        </form>
        <ErrorLine />
        <div className="ob-examples" role="group" aria-label="Examples">
          {EXAMPLES.map(
            (text) =>
              (
                <button
                  type="button"
                  onClick={() => {
                    description.value = text;
                    document.getElementById("ob-prompt")?.focus();
                  }}
                >
                  {text}
                </button>
              ) as Node,
          )}
        </div>
        <p className="ob-foot">
          Production defaults are on from the first file: strict CSP, CSRF, typed env, health
          checks. Everything is plain code in this folder.{" "}
          <button
            type="button"
            className="ob-link"
            onClick={() => void act("mode", { mode: "forms" })}
          >
            Prefer forms?
          </button>
        </p>
      </main>
    </div>
  ) as Node;
}

// ---------------------------------------------------------------------------
// The header of the plan screens
// ---------------------------------------------------------------------------

const renaming = state(false);
const newName = state("");

function AppName(): Node {
  return view(
    () => [planNow()?.appName ?? null, planNow()?.appNameEdited ?? false, renaming.value] as const,
    ([name, edited, editingName]) => {
      if (editingName) {
        return (
          <form
            className="ob-row"
            aria-label="Rename the app"
            onSubmit={async (event: Event) => {
              event.preventDefault();
              if ((await act("name", { name: newName.value })) !== null) renaming.value = false;
            }}
          >
            <label for="ob-name" className="sr-only">
              App name
            </label>
            <input id="ob-name" className="ob-name-input" bind:value={newName} />
            <button type="submit" className="wb-btn">
              Save
            </button>
            <button type="button" className="wb-btn" onClick={() => (renaming.value = false)}>
              Cancel
            </button>
          </form>
        ) as Node;
      }
      return (
        <div className="ob-row">
          <button
            type="button"
            className="ob-app-name"
            aria-label={`${name ?? "Your app"}. Rename`}
            onClick={() => {
              newName.value = name ?? "";
              renaming.value = true;
              queueMicrotask(() => document.getElementById("ob-name")?.focus());
            }}
          >
            {name ?? "Your app"}
          </button>
          <span className="ob-muted">
            {name === null
              ? "name it anytime"
              : edited
                ? "rename anytime"
                : "named by Claude, rename anytime"}
          </span>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function BuildIssues(): Node {
  return view(
    () => buildResult.value,
    (result) => {
      if (result === null || result.ready) return null;
      return (
        <div className="ob-issues" role="alert">
          <strong>Before building:</strong>
          <ul>{result.issues.map((issue) => (<li>{issue}</li>) as Node)}</ul>
          <button type="button" className="ob-link" onClick={() => (buildResult.value = null)}>
            Close
          </button>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function PlanHeader({ doc }: { doc: PlanDoc }): Node {
  const forms = doc.mode === "forms";
  const canDescribe = doc.status === "planned" || doc.revision > 0 || doc.status === "manual";
  return (
    <header className="ob-head">
      <div className="ob-brand">
        <LogoIcon />
        <AppName />
      </div>
      <div className="ob-row">
        {canDescribe
          ? ((
              <button
                type="button"
                className="ob-link"
                onClick={() => void act("mode", { mode: forms ? "describe" : "forms" })}
              >
                {forms
                  ? doc.revision > 0
                    ? "Back to the conversation"
                    : "Describe it instead"
                  : "Prefer forms?"}
              </button>
            ) as Node)
          : ""}
        {settings.value?.extending
          ? ""
          : ((
              <button
                type="button"
                className="ob-link ob-quiet"
                onClick={() => {
                  if (confirm("Start over? The plan and its attachments are forgotten.")) {
                    description.value = "";
                    buildResult.value = null;
                    void act("reset", {});
                  }
                }}
              >
                Start over
              </button>
            ) as Node)}
        <button
          type="button"
          className="ob-build"
          disabled={doc.status === "planning"}
          onClick={() => void buildIt()}
        >
          Build it
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </header>
  ) as Node;
}

// ---------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------

const reply = state("");

async function sendReply(): Promise<void> {
  const text = reply.value.trim();
  if (text === "") return;
  if ((await act("reply", { text })) !== null) reply.value = "";
}

function QuestionCard({ question }: { question: PlanDocQuestion }): Node {
  const long = question.options.some((o) => o.label.length > 28);
  const busyAnswering = compute(() => answering.value !== null);
  const chosen = (choice: string): ReturnType<typeof compute<boolean>> =>
    compute(() => {
      const now = answering.value;
      return now !== null && Object.is(now.question, question.id) && Object.is(now.choice, choice);
    });
  return (
    <div className="ob-question" role="group" aria-label={question.question}>
      <p className="ob-ask">
        <strong>{question.question}</strong>
      </p>
      {question.why === "" ? "" : ((<p className="ob-why">{question.why}</p>) as Node)}
      <div className={long ? "ob-options ob-options-long" : "ob-options"}>
        {question.options.map((option) => {
          const recommended = Object.is(option.id, question.recommended);
          return (
            <button
              type="button"
              className="ob-option"
              data-recommended={recommended ? "true" : "false"}
              disabled={busyAnswering}
              aria-pressed={chosen(option.id)}
              aria-busy={chosen(option.id)}
              onClick={() => void answerQuestion(question.id, { option: option.id })}
            >
              {option.label}
              {recommended ? ((<span className="ob-rec">recommended</span>) as Node) : ""}
            </button>
          ) as Node;
        })}
        <button
          type="button"
          className="ob-option ob-later"
          disabled={busyAnswering}
          aria-pressed={chosen("later")}
          aria-busy={chosen("later")}
          onClick={() => void answerQuestion(question.id, { later: true })}
        >
          Decide later
        </button>
      </div>
    </div>
  ) as Node;
}

type ThreadScroll = { top: number; atBottom: boolean } | null;

function threadElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".ob-thread");
}

/** Where the thread is scrolled, read before a rebuild replaces its entries. */
function threadScroll(): ThreadScroll {
  const el = threadElement();
  if (el === null) return null;
  return { top: el.scrollTop, atBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 24 };
}

/**
 * Every plan update rebuilds the entries, which resets the scroll to the top. Put it back: follow
 * new messages only when the user was already at the bottom (or on first show), else stay put.
 */
let pendingScroll: { before: ThreadScroll } | null = null;

function restoreThreadScroll(before: ThreadScroll): void {
  // A second rebuild before the restore (the socket and a reload both bring the plan) would read
  // the scroll the first one reset, so the first reading stands until it is put back.
  if (pendingScroll !== null) return;
  pendingScroll = { before };
  requestAnimationFrame(() => {
    const saved = pendingScroll?.before ?? null;
    pendingScroll = null;
    const el = threadElement();
    if (el === null) return;
    el.scrollTop = saved === null || saved.atBottom ? el.scrollHeight : saved.top;
  });
}

function Thread(): Node {
  return view(
    () => ({ doc: planNow(), scroll: threadScroll() }),
    ({ doc, scroll }) => {
      if (doc === null) return null;
      restoreThreadScroll(scroll);
      const nodes: Node[] = doc.thread.map((entry) => {
        if (entry.role === "user") return (<div className="ob-user">{entry.text}</div>) as Node;
        if (entry.role === "note") return (<p className="ob-note">{entry.text}</p>) as Node;
        return (<p className="ob-say">{entry.text}</p>) as Node;
      });
      if (doc.status === "planning") {
        nodes.push(
          (
            <div className="ob-working" role="status">
              <span className="wb-spin" aria-hidden="true" />
              Claude is reading your description and sketching the app. This takes about a minute.
              <button type="button" className="ob-link" onClick={() => void act("stop", {})}>
                Stop
              </button>
            </div>
          ) as Node,
        );
        return nodes;
      }
      const open = doc.questions.find((q) => q.answer === null);
      if (doc.working) {
        nodes.push(
          (
            <div className="ob-working" role="status">
              <span className="wb-spin" aria-hidden="true" />
              {`Updating the blueprint with ${doc.pending.length === 1 ? "your answer" : `${doc.pending.length} answers`}`}
            </div>
          ) as Node,
        );
      } else if (doc.pending.length > 0) {
        nodes.push(
          (
            <div className="ob-row">
              <span className="ob-muted">{`${doc.pending.length} not yet in the blueprint.`}</span>
              <button type="button" className="wb-btn" onClick={() => void act("retry", {})}>
                Retry
              </button>
            </div>
          ) as Node,
        );
      }
      if (open !== undefined) nodes.push(QuestionCard({ question: open }));
      else if (doc.questions.length > 0) {
        nodes.push(
          (
            <p className="ob-muted">
              Everything else has a sensible default. You can build now and change it later.
            </p>
          ) as Node,
        );
      }
      return nodes;
    },
  ) as unknown as Node;
}

function Conversation(): Node {
  return (
    <section className="ob-conversation" aria-label="Conversation">
      <div className="ob-thread">
        <Thread />
      </div>
      <form
        className="ob-composer"
        aria-label="Reply to Claude"
        onSubmit={(event: Event) => {
          event.preventDefault();
          void sendReply();
        }}
      >
        <label for="ob-reply" className="sr-only">
          Reply to Claude
        </label>
        <textarea
          id="ob-reply"
          rows={2}
          placeholder="Reply, or say what to change..."
          bind:value={reply}
          disabled={compute(() => planNow()?.status !== "planned")}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              void sendReply();
            }
          }}
        />
        <button
          type="submit"
          className="ob-send"
          aria-label="Send"
          disabled={compute(() => planNow()?.status !== "planned")}
        >
          <SendIcon />
        </button>
      </form>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Prefer forms: the question graph as a form
// ---------------------------------------------------------------------------

const SOURCE_TEXT: Record<AnswerSource, string> = {
  you: "yours",
  claude: "from Claude",
  default: "default",
};

function setAnswer(id: string, value: unknown): void {
  void act("setting", { id, value });
}

function Control({ question, value }: { question: Question; value: unknown }): Node {
  const id = `ob-q-${question.id.replace(/\./g, "-")}`;
  if (question.kind === "single" || question.kind === "multi") {
    const picked = Array.isArray(value) ? (value as string[]) : [String(value ?? "")];
    return (
      <div
        className="ob-toggles"
        role={question.kind === "single" ? "radiogroup" : "group"}
        aria-labelledby={`${id}-label`}
      >
        {(question.options ?? []).map((option) => {
          const on = picked.includes(option.id);
          const next =
            question.kind === "single"
              ? option.id
              : on
                ? picked.filter((p) => p !== option.id)
                : [...picked, option.id];
          return (
            <button
              type="button"
              className="ob-toggle"
              role={question.kind === "single" ? "radio" : undefined}
              aria-checked={question.kind === "single" ? (on ? "true" : "false") : undefined}
              aria-pressed={question.kind === "multi" ? (on ? "true" : "false") : undefined}
              title={option.hint}
              onClick={() => setAnswer(question.id, next)}
            >
              {option.label}
            </button>
          ) as Node;
        })}
      </div>
    ) as Node;
  }
  if (question.kind === "text") {
    return (
      <input
        id={id}
        type="text"
        className="ob-text"
        spellcheck={false}
        value={String(value ?? "")}
        onChange={(event: Event) =>
          setAnswer(question.id, (event.currentTarget as HTMLInputElement).value)
        }
      />
    ) as Node;
  }
  return (
    <textarea
      id={id}
      className="ob-text"
      rows={3}
      spellcheck={false}
      value={Array.isArray(value) ? (value as string[]).join("\n") : ""}
      onChange={(event: Event) =>
        setAnswer(question.id, (event.currentTarget as HTMLTextAreaElement).value.split("\n"))
      }
    />
  ) as Node;
}

function Forms(): Node {
  return (
    <section className="ob-conversation ob-forms" aria-label="Questions">
      <div className="ob-thread">
        {view(
          () => planNow(),
          (doc) => {
            if (doc === null) return null;
            const resolved = resolveAnswers(doc.answers, doc.prefill);
            const shown = new Set(visibleQuestions(resolved.values).map((q) => q.id));
            const nodes: Node[] = [];
            if (doc.note !== null) nodes.push((<p className="ob-note">{doc.note}</p>) as Node);
            nodes.push(
              (
                <p className="ob-muted">
                  Every question has a default: skip any of them, or build now. Answers show where
                  they came from.
                </p>
              ) as Node,
            );
            for (const group of QUESTION_GROUPS) {
              const questions = QUESTIONS.filter((q) => q.group === group.id && shown.has(q.id));
              if (questions.length === 0) continue;
              nodes.push(
                (
                  <fieldset className="ob-group">
                    <legend>{group.label}</legend>
                    {questions.map((question) => {
                      const id = `ob-q-${question.id.replace(/\./g, "-")}`;
                      const source = resolved.source[question.id] ?? "default";
                      return (
                        <div className="ob-q">
                          <div className="ob-q-head">
                            <label id={`${id}-label`} for={id}>
                              {question.label}
                            </label>
                            <span className="ob-source" data-source={source}>
                              {SOURCE_TEXT[source]}
                            </span>
                            {source === "you"
                              ? ((
                                  <button
                                    type="button"
                                    className="ob-link"
                                    aria-label={`Reset ${question.label}`}
                                    onClick={() => setAnswer(question.id, null)}
                                  >
                                    Reset
                                  </button>
                                ) as Node)
                              : ""}
                          </div>
                          {question.help === undefined
                            ? ""
                            : ((<span className="ob-hint">{question.help}</span>) as Node)}
                          <Control question={question} value={resolved.values[question.id]} />
                        </div>
                      ) as Node;
                    })}
                  </fieldset>
                ) as Node,
              );
            }
            return nodes;
          },
        )}
      </div>
    </section>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Build it: the handoff to the next step
// ---------------------------------------------------------------------------

function Handoff({ doc }: { doc: PlanDoc }): Node {
  return (
    <main className="ob-handoff" aria-label="Build">
      <div className="ob-card ob-handoff-card">
        <h1>Your plan is ready</h1>
        <p>{summaryOf(doc)}.</p>
        <p className="ob-note" role="status">
          {doc.handoff?.message ?? "Building comes in the next step."}
        </p>
        <div className="ob-row">
          <button
            type="button"
            className="wb-btn wb-btn-primary"
            onClick={() => void act("reopen", {})}
          >
            Back to the plan
          </button>
        </div>
      </div>
    </main>
  ) as Node;
}

// ---------------------------------------------------------------------------
// Asking a build for changes: the plan again, the build's branch still checked out
// ---------------------------------------------------------------------------

/** A Settings proposal in the plan (PRD-154 step 5): the app exists; Build it adds to it. */
function ExtendBanner(): Node {
  return view(
    () => settings.value?.extending ?? null,
    (extending) => {
      if (extending === null) return null;
      return (
        <div className="wb-banner" role="region" aria-label="Adding to the app">
          <p>
            {`Adding to the app: "${extending.added}". The new parts are marked. Answer, edit or tell Claude what to change, then Build it: Studio builds only what is new, on its own branch. Nothing existing is removed.`}
          </p>
          <button type="button" className="wb-btn" onClick={() => void backToSettings()}>
            Back to settings
          </button>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function ChangesBanner(): Node {
  return view(
    () => [build.value?.phase ?? null, build.value?.branch?.branch ?? null] as const,
    ([phase, branch]) => {
      if (phase !== "changes") return null;
      return (
        <div className="wb-banner" role="region" aria-label="Changes to the build">
          <p>
            {`Changing the build on ${branch ?? "its branch"}. Answer, edit the blueprint or tell Claude what to change, then Build it: the next turn continues on that branch.`}
          </p>
          <button type="button" className="wb-btn" onClick={() => void backToBuild()}>
            Back to the build
          </button>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

// ---------------------------------------------------------------------------
// The screen for the plan's state
// ---------------------------------------------------------------------------

export function Onboarding(): Node {
  return view(
    () => [planNow()?.status ?? null, planNow()?.mode ?? null] as const,
    ([status, mode]) => {
      const doc = planNow();
      if (doc === null || status === null) {
        return (
          <div className="ob ob-loading" role="status">
            Loading
          </div>
        ) as Node;
      }
      if (status === "start") return StartScreen();
      return (
        <div className="ob ob-plan">
          {view(
            () => [planNow()?.appName, planNow()?.revision] as const,
            () => PlanHeader({ doc: planNow() ?? doc }),
          )}
          <ChangesBanner />
          <ExtendBanner />
          <BuildIssues />
          <ErrorLine />
          {status === "handoff" ? (
            Handoff({ doc })
          ) : (
            <div className="ob-body">
              {mode === "forms" ? <Forms /> : <Conversation />}
              {status === "planning" ? <BlueprintPending /> : <BlueprintPane />}
            </div>
          )}
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}
