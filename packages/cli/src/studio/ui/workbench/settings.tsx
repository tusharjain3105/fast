// Project settings (PRD-154 step 5, Settings.dc.html). Describe: the original description, kept;
// what the person adds to it; Claude's proposal of only what is new, which "Plan it with Claude"
// puts into the plan conversation. Capabilities: each one with the files that use it; turning
// one off deletes no code and lists what still depends on it.

import { compute, state } from "@fast/core";

import type { Proposal } from "../../settings";
import { view } from "../shared";
import {
  addition,
  capabilities,
  type CapabilityView,
  discardProposal,
  planIt,
  propose,
  sending,
  settings,
  settingsError,
  settingsNow,
  stopProposing,
  turnedOff,
  turnOff,
} from "./settings-state";
import { availability, status } from "./state";

type Section = "describe" | "capabilities";
const section = state<Section>("describe");

const SECTIONS: { id: Section; label: string }[] = [
  { id: "describe", label: "Describe" },
  { id: "capabilities", label: "Capabilities" },
];

function dateOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function codes(items: string[]): Node[] {
  return items.flatMap((item, i) => [
    ...(i === 0 ? [] : [document.createTextNode(i === items.length - 1 ? " and " : ", ")]),
    (<code>{item}</code>) as Node,
  ]);
}

function proposalLines(proposal: Proposal, caps: CapabilityView[]): Node[] {
  const plan = proposal.plan;
  const lines: Node[] = [];
  if (plan.entities.length > 0) {
    const names = plan.entities.map((e) => e.name);
    const linked = [
      ...new Set(
        plan.entities
          .flatMap((e) => e.relations.map((r) => r.entity))
          .filter((n) => !names.includes(n)),
      ),
    ];
    lines.push(
      (
        <li>
          {plan.entities.length === 1 ? "New entity " : "New entities "}
          {codes(names)}
          {linked.length === 0 ? "" : `, linked to ${linked.join(" and ")}`}
        </li>
      ) as Node,
    );
  }
  if (plan.routes.length > 0) {
    lines.push(
      (
        <li>
          {"Routes: "}
          {codes(plan.routes.map((r) => r.path))}
        </li>
      ) as Node,
    );
  }
  for (const flow of plan.flows) {
    lines.push((<li>{`A flow: ${flow.name}. ${flow.purpose}`}</li>) as Node);
  }
  const on = new Set(caps.filter((c) => c.on).map((c) => c.id));
  const turnedOn = plan.capabilities.filter((c) => !on.has(c));
  if (turnedOn.length > 0) {
    const labels = turnedOn.map((id) => caps.find((c) => c.id === id)?.label ?? id);
    lines.push((<li>{`Turns on: ${labels.join(", ")}`}</li>) as Node);
  }
  if (plan.questions.length > 0) {
    const count =
      plan.questions.length === 1 ? "One question" : `${plan.questions.length} questions`;
    lines.push((<li>{`${count}: ${plan.questions.map((q) => q.question).join(" ")}`}</li>) as Node);
  }
  if (lines.length === 0) {
    lines.push((<li>Nothing new: the app has all of this already.</li>) as Node);
  }
  return lines;
}

function ProposalCard(): Node {
  return view(
    () =>
      [
        settings.value?.status ?? "idle",
        settings.value?.proposal ?? null,
        capabilities.value,
      ] as const,
    ([phase, proposal, caps]) => {
      if (phase === "planning") {
        return (
          <div className="st-card st-card-wait" role="status">
            <p>Claude is reading your app and the addition. It proposes only what is new.</p>
            <div className="st-row">
              <button type="button" className="wb-btn" onClick={() => void stopProposing()}>
                Stop
              </button>
            </div>
          </div>
        ) as Node;
      }
      if (proposal === null) return null;
      return (
        <div className="st-card st-proposal" role="region" aria-label="Proposed changes">
          <div className="st-card-head">
            <h3>Proposed changes</h3>
            <span>Nothing existing is removed</span>
          </div>
          {proposal.plan.message === ""
            ? ""
            : ((<p className="st-message">{proposal.plan.message}</p>) as Node)}
          <ul>{proposalLines(proposal as Proposal, caps as CapabilityView[])}</ul>
          {proposal.skipped.length === 0
            ? ""
            : ((
                <p className="st-skipped">{`Left out, the app has them already: ${proposal.skipped.join(", ")}.`}</p>
              ) as Node)}
          <div className="st-row">
            <button
              type="button"
              className="wb-btn wb-btn-primary st-big"
              onClick={() => void planIt()}
            >
              Plan it with Claude
            </button>
            <button type="button" className="wb-btn st-big" onClick={() => void discardProposal()}>
              Discard
            </button>
          </div>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function Describe(): Node {
  const ready = compute(() => availability.value?.state === "ready");
  return (
    <section className="st-section" aria-labelledby="st-describe">
      <div className="st-intro">
        <h2 id="st-describe">What changed about your app?</h2>
        <p>Your original description is kept. Add to it, and Studio proposes only what is new.</p>
      </div>
      {view(
        () => [settings.value?.original ?? null, settings.value?.additions ?? []] as const,
        ([original, additions]) =>
          (
            <div className="st-original">
              <span className="st-label">
                {original === null ? "No description yet" : `Original, ${dateOf(original.at)}`}
              </span>
              {original === null
                ? "This app was made without one. Describe what to add, and Studio reads the app as it is."
                : original.text}
              {additions.map(
                (a) =>
                  (
                    <span className="st-added">
                      <span className="st-label">{`Added, ${dateOf(a.at)}`}</span>
                      {a.text}
                    </span>
                  ) as Node,
              )}
            </div>
          ) as Node,
      )}
      <div className="st-field">
        <label for="st-add">Add to the description</label>
        <textarea
          id="st-add"
          rows={3}
          placeholder="We now also want sellers to rent out items for events, with a deposit."
          bind:value={addition}
          disabled={compute(() => settings.value?.status === "planning")}
        />
        <div className="st-row">
          <button
            type="button"
            className="wb-btn wb-btn-primary st-big"
            disabled={compute(
              () =>
                !ready.value ||
                sending.value ||
                addition.value.trim() === "" ||
                settings.value?.status === "planning",
            )}
            onClick={() => void propose()}
          >
            Propose changes
          </button>
          {view(
            () => availability.value?.state ?? null,
            (state) =>
              state === null || state === "ready"
                ? null
                : ((
                    <span className="st-hint">
                      {state === "missing"
                        ? "Claude Code is not installed, so Studio cannot propose changes."
                        : "Claude Code is not signed in. Run claude, sign in, then come back."}
                    </span>
                  ) as Node),
          )}
        </div>
      </div>
      {view(
        () => settings.value?.error ?? null,
        (error) =>
          error === null
            ? null
            : ((
                <p className="st-error" role="alert">
                  {error}
                </p>
              ) as Node),
      )}
      <ProposalCard />
      <div className="st-note">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16h.01" />
        </svg>
        <span>
          Turning a capability off never deletes code your app uses. Studio lists what still depends
          on it instead.
        </span>
      </div>
    </section>
  ) as Node;
}

function CapabilityRow({ cap }: { cap: CapabilityView }): Node {
  return (
    <li className="st-cap" data-on={cap.on ? "true" : "false"}>
      <div className="st-cap-main">
        <span className="st-cap-name">{cap.label}</span>
        <span className="st-cap-state">
          {`${cap.on ? "On" : "Off"}, ${cap.source === "plan" ? "in the plan" : "found in the code"}${
            cap.files.length === 0
              ? ""
              : ` · ${cap.files.length} file${cap.files.length === 1 ? "" : "s"} use${cap.files.length === 1 ? "s" : ""} it`
          }`}
        </span>
      </div>
      {cap.on
        ? ((
            <button
              type="button"
              className="wb-btn"
              aria-label={`Turn ${cap.label} off`}
              onClick={() => void turnOff(cap.id)}
            >
              Turn off
            </button>
          ) as Node)
        : ((
            <button
              type="button"
              className="wb-btn"
              aria-label={`Turn ${cap.label} on`}
              onClick={() => {
                // Turning one on writes code, so it goes through the description and a plan.
                addition.value = `We now also need ${cap.label.toLowerCase()}.`;
                section.value = "describe";
              }}
            >
              Turn on
            </button>
          ) as Node)}
    </li>
  ) as Node;
}

function Capabilities(): Node {
  return (
    <section className="st-section" aria-labelledby="st-caps">
      <div className="st-intro">
        <h2 id="st-caps">Capabilities</h2>
        <p>
          Turning one on goes through the description, so Claude plans the code it needs. Turning
          one off deletes nothing: Studio lists the files that still use it.
        </p>
      </div>
      {view(
        () => turnedOff.value,
        (off) =>
          off === null
            ? null
            : ((
                <div className="st-card st-off" role="status">
                  <p>{off.message}</p>
                  {off.files.length === 0
                    ? ""
                    : ((
                        <ul className="st-files">
                          {off.files.map(
                            (f) =>
                              (
                                <li>
                                  <code>{f}</code>
                                </li>
                              ) as Node,
                          )}
                        </ul>
                      ) as Node)}
                </div>
              ) as Node),
      )}
      {view(
        () => capabilities.value,
        (caps) =>
          (
            <ul className="st-caps">
              {(caps as CapabilityView[]).map((cap) => CapabilityRow({ cap }))}
            </ul>
          ) as Node,
      )}
    </section>
  ) as Node;
}

export function SettingsArea(): Node {
  return (
    <main className="st" aria-label="Project settings">
      <header className="st-head">
        <div className="st-title">
          <span className="st-app">
            {compute(() => settingsNow()?.appName ?? status.value?.app.name ?? "")}
          </span>
          <h1>Project settings</h1>
        </div>
        <span className="st-sub">
          The same plan as onboarding. Changing it builds only the difference.
        </span>
      </header>
      <div className="st-body">
        <nav className="st-nav" aria-label="Settings sections">
          {SECTIONS.map(
            (s) =>
              (
                <button
                  type="button"
                  aria-current={compute(() => (Object.is(section.value, s.id) ? "page" : "false"))}
                  onClick={() => {
                    section.value = s.id;
                  }}
                >
                  {s.label}
                </button>
              ) as Node,
          )}
        </nav>
        <div className="st-main">
          {view(
            () => settingsError.value,
            (error) =>
              error === null
                ? null
                : ((
                    <p className="st-error" role="alert">
                      {error}
                    </p>
                  ) as Node),
          )}
          {view(
            () => section.value,
            (which) => (which === "describe" ? Describe() : Capabilities()),
          )}
        </div>
      </div>
    </main>
  ) as Node;
}
