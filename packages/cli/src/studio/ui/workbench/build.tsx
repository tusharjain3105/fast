// The build screen (PRD-154 step 4, Review.dc.html): the build streaming in by section, each step
// labelled Fast tool or Claude with file counts, Studio's own checks, then the running app with
// "Viewing as", "Try these" and "Left for you"; Keep, Discard, Ask for changes and See the diff.

import { compute } from "@fast/core";

import { view } from "../shared";
import { appOrigin, Frame, FRAME_NAME, host, navigate, onRouteSubmit, typedPath } from "./app-area";
import {
  askForChanges,
  buildError,
  buildNow,
  type BuildState,
  type DiffFile,
  diffFiles,
  diffOpen,
  discardBuild,
  keepBuild,
  leaveFailed,
  narrow,
  openDiff,
  patchShown,
  runChecksUnsandboxed,
  showPatch,
  signInFrame,
  stopBuild,
  viewingAs,
} from "./build-state";
import { CloseIcon, LogoIcon, ReloadIcon } from "./icons";
import { appName, appPath } from "./state";

type Line = BuildState["lines"][number];
type SectionId = Line["section"];

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "config", label: "Config, env and security defaults" },
  { id: "data", label: "Data" },
  { id: "auth", label: "Sign-in and payments" },
  { id: "domain", label: "Domain rules" },
  { id: "pages", label: "Pages" },
  { id: "checks", label: "Checks" },
];

const HEADINGS: Record<BuildState["phase"], string> = {
  scaffolding: "Setting up your app",
  building: "Claude is building your app",
  checking: "Checking your app",
  review: "Your app is running",
  changes: "Planning changes",
  failed: "The build stopped",
};

function titleCase(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** "generators, 4 files", "Claude, 9 files" or "generators and Claude, 21 files". */
export function provenance(lines: readonly Line[]): string {
  const fast = new Set(lines.filter((l) => l.label === "Fast tool").flatMap((l) => l.files));
  const claude = new Set(lines.filter((l) => l.label === "Claude").flatMap((l) => l.files));
  const all = new Set([...fast, ...claude]);
  const files = all.size === 0 ? "" : `, ${all.size} file${all.size === 1 ? "" : "s"}`;
  if (fast.size > 0 && claude.size > 0) return `generators and Claude${files}`;
  if (fast.size > 0) return `generators${files}`;
  if (claude.size > 0) return `Claude${files}`;
  if (lines.some((l) => l.label === "Fast tool")) return "generators";
  if (lines.some((l) => l.label === "Claude")) return "Claude";
  return lines.length === 0 ? "" : "Studio";
}

function markOf(lines: readonly Line[]): { mark: string; tone: string; said: string } {
  if (lines.some((l) => l.ok === null)) return { mark: "●", tone: "run", said: "in progress" };
  if (lines.some((l) => l.ok === false)) return { mark: "✕", tone: "fail", said: "has a failure" };
  if (lines.length > 0) return { mark: "✓", tone: "ok", said: "done" };
  return { mark: "○", tone: "wait", said: "not started" };
}

function LineRow(line: Line): Node {
  const mark = line.ok === null ? "…" : line.ok ? "✓" : "✕";
  return (
    <li>
      <span className="bs-line-mark" aria-hidden="true">
        {mark}
      </span>
      <span className="bs-line-text">{line.text}</span>
      <span
        className="wb-by"
        data-by={line.label === "Claude" ? "claude" : line.label === "Studio" ? "studio" : "fast"}
      >
        {line.label}
        {line.files.length > 1 ? `, ${line.files.length} files` : ""}
      </span>
    </li>
  ) as Node;
}

function checkSummary(b: BuildState): string {
  const parts = b.checks.map((run) => {
    if (run.skipped !== null) return `${run.name}: ${run.skipped}`;
    return `${run.name} ${run.ok ? "passes" : run.timedOut ? "timed out" : "fails"}`;
  });
  const hits = b.smoke?.hits ?? [];
  if (hits.length > 0) {
    const good = hits.filter((h) => h.ok).length;
    parts.push(`${good} of ${hits.length} route visits answered well`);
  }
  return parts.join(" · ");
}

function Sections(b: BuildState): Node {
  return (
    <ol className="bs-sections" aria-label="Build steps">
      {SECTIONS.map((section) => {
        const lines = b.lines.filter((l) => l.section === section.id);
        const { mark, tone, said } = markOf(lines);
        const extra = section.id === "checks" && b.checks.length > 0 ? checkSummary(b) : "";
        const details = (
          <details>
            <summary>
              <span className="sr-only">{`${said}: `}</span>
              {section.label}
              <span className="bs-prov">{provenance(lines)}</span>
            </summary>
            {extra === "" ? "" : ((<p className="bs-check-summary">{extra}</p>) as Node)}
            {lines.length === 0
              ? ""
              : ((<ul className="bs-lines">{lines.map((line) => LineRow(line))}</ul>) as Node)}
          </details>
        ) as HTMLDetailsElement;
        // Open while it runs or failed, and Checks always: what the person needs to read.
        details.open = section.id === "checks" || lines.some((l) => l.ok !== true);
        return (
          <li className="bs-section" data-tone={tone}>
            <span className="bs-mark" aria-hidden="true">
              {mark}
            </span>
            {details}
          </li>
        ) as Node;
      })}
    </ol>
  ) as Node;
}

function frameTarget(): { origin: string; frameName: string } | null {
  const origin = appOrigin();
  return origin === null ? null : { origin, frameName: FRAME_NAME };
}

async function tryAs(role: string | null, path: string): Promise<void> {
  const target = frameTarget();
  if (target === null) return;
  if (Object.is(role, viewingAs.value)) {
    navigate(path);
    return;
  }
  appPath.value = path;
  typedPath.value = path;
  await signInFrame(role, path, target);
}

function TryThese(b: BuildState): Node {
  if (b.tryThese.length === 0) return (<span />) as Node;
  return (
    <div className="bs-box" role="region" aria-label="Try these">
      <span className="bs-box-title">Try these</span>
      {b.tryThese.map(
        (item) =>
          (
            <a
              href={item.path}
              onClick={(event: Event) => {
                event.preventDefault();
                void tryAs(item.role, item.path);
              }}
            >
              {item.label}
            </a>
          ) as Node,
      )}
      {b.roles.length === 0
        ? ""
        : ((<span className="bs-note">Studio switches the signed-in role for you.</span>) as Node)}
    </div>
  ) as Node;
}

function LeftForYou(b: BuildState): Node {
  if (b.leftForYou.length === 0) return (<span />) as Node;
  return (
    <div className="bs-box bs-left" role="region" aria-label="Left for you">
      <span className="bs-box-title">Left for you</span>
      <ul>{b.leftForYou.map((item) => (<li>{item}</li>) as Node)}</ul>
    </div>
  ) as Node;
}

function Progress(): Node {
  return view(
    () => buildNow(),
    (b) => {
      if (b === null) return null;
      const intro =
        b.phase === "review"
          ? "Built on its own branch from a checkpoint. Try it on the right; nothing touches your main branch until you keep it."
          : b.phase === "failed"
            ? "Nothing was kept. Read why below, then go back to the plan or discard the build."
            : "Studio builds on its own branch from a checkpoint. Steps appear as they happen.";
      return (
        <section className="bs-progress" aria-label="Build progress">
          <div>
            <h1>{HEADINGS[b.phase]}</h1>
            <p className="bs-intro">{intro}</p>
          </div>
          {b.error === null
            ? ""
            : ((
                <p className="wb-error" role="alert">
                  {b.error}
                </p>
              ) as Node)}
          {b.checksWaiting === null || b.checksWaiting === undefined || b.phase !== "review"
            ? ""
            : ((
                <div className="bs-note" role="alert">
                  <p>
                    {`Studio did not run the checks: there is no sandbox here to run the code Claude wrote in (${b.checksWaiting}).`}
                  </p>
                  <button
                    type="button"
                    className="wb-btn"
                    onClick={() => void runChecksUnsandboxed()}
                  >
                    Run checks without a sandbox
                  </button>
                </div>
              ) as Node)}
          {Sections(b)}
          {b.summary === null
            ? ""
            : ((
                <p className="bs-summary">{b.summary.split(/\n\s*left for you:?/i)[0]}</p>
              ) as Node)}
          {b.denied.length === 0
            ? ""
            : ((
                <p className="bs-note">
                  {`Claude's permissions refused ${b.denied.length} call${b.denied.length === 1 ? "" : "s"}: ${b.denied
                    .slice(0, 3)
                    .map((d) => `${d.tool}${d.detail === null ? "" : ` ${d.detail}`}`)
                    .join("; ")}`}
                </p>
              ) as Node)}
          {TryThese(b)}
          {LeftForYou(b)}
        </section>
      ) as Node;
    },
  ) as unknown as Node;
}

function RoleSwitch(): Node {
  return view(
    () => [buildNow()?.roles.join(",") ?? "", viewingAs.value] as const,
    ([joined, current]) => {
      const roles = joined === "" ? [] : joined.split(",");
      const select = (
        <select
          aria-label="Viewing as"
          onChange={(event: Event) => {
            const value = (event.target as HTMLSelectElement).value;
            void tryAs(value === "" ? null : value, appPath.value);
          }}
        >
          <option value="">Everyone</option>
          {roles.map((role) => (<option value={role}>{titleCase(role)}</option>) as Node)}
        </select>
      ) as HTMLSelectElement;
      select.value = current ?? "";
      return (
        <label className="bs-role">
          <span>Viewing as</span>
          {select}
        </label>
      ) as Node;
    },
  ) as unknown as Node;
}

function RunningApp(): Node {
  return (
    <section className="bs-app" aria-label="Running app">
      <div className="bs-appbar">
        <form className="wb-route" onSubmit={onRouteSubmit} aria-label="Route">
          <span className="wb-route-host">{host}</span>
          <input aria-label="Path" spellcheck={false} bind:value={typedPath} />
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="Reload the app"
            onClick={() => navigate(appPath.value)}
          >
            <ReloadIcon />
          </button>
        </form>
        <div className="bs-appbar-right">
          <RoleSwitch />
          <button
            type="button"
            className="wb-icon-btn bs-phone"
            aria-label="Phone width"
            aria-pressed={compute(() => (narrow.value ? "true" : "false"))}
            onClick={() => (narrow.value = !narrow.value)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <rect x="7" y="3" width="10" height="18" rx="2" />
            </svg>
          </button>
        </div>
      </div>
      <div className="bs-stage">
        <div
          className="wb-frame bs-frame"
          data-narrow={compute(() => (narrow.value ? "true" : "false"))}
        >
          <Frame />
        </div>
      </div>
    </section>
  ) as Node;
}

const BY: Record<string, string> = {
  fast: "Fast tool",
  claude: "Claude",
  "fast-edited": "Fast tool, then Claude",
};

function DiffRow(file: DiffFile): Node {
  return (
    <li>
      <button type="button" className="bs-diff-file" onClick={() => void showPatch(file.path)}>
        <span className="mono">{file.path}</span>
        <span className="bs-diff-meta">
          <span className="wb-by" data-by={file.by === "claude" ? "claude" : "fast"}>
            {BY[file.by] ?? file.by}
          </span>
          <span className="mono">
            {file.status === "deleted" ? "deleted" : `+${file.added} −${file.removed}`}
          </span>
        </span>
      </button>
    </li>
  ) as Node;
}

function DiffPanel(): Node {
  return view(
    () => [diffOpen.value, diffFiles.value, patchShown.value] as const,
    ([open, files, patch]) => {
      if (!open) return null;
      const list = (files ?? []) as DiffFile[];
      return (
        <div className="bs-diff" role="dialog" aria-label="Changes on this branch">
          <div className="bs-diff-head">
            <h2>
              {files === null
                ? "Reading the changes"
                : `${list.length} files changed on this branch`}
            </h2>
            <button
              type="button"
              className="wb-icon-btn"
              aria-label="Close the diff"
              onClick={() => (diffOpen.value = false)}
            >
              <CloseIcon />
            </button>
          </div>
          <ul className="bs-diff-list">{list.map((file) => DiffRow(file))}</ul>
          {patch === null
            ? ""
            : ((
                <div className="bs-patch" role="region" aria-label={`Diff of ${patch.path}`}>
                  <span className="mono">{patch.path}</span>
                  <pre>{patch.patch}</pre>
                </div>
              ) as Node)}
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function Header(): Node {
  return view(
    () =>
      [buildNow()?.phase ?? null, buildNow()?.branch?.branch ?? null, buildNow()?.appName] as const,
    ([phase, branch, name]) => {
      const working = phase === "scaffolding" || phase === "building" || phase === "checking";
      return (
        <header className="bs-head">
          <div className="wb-brand">
            <LogoIcon />
            <span className="wb-brand-name">{name ?? appName}</span>
            {branch === null
              ? ""
              : ((<span className="bs-branch">{`on branch ${branch}`}</span>) as Node)}
          </div>
          <div className="bs-actions">
            {phase === "building"
              ? ((
                  <button type="button" className="wb-btn" onClick={() => void stopBuild()}>
                    Stop building
                  </button>
                ) as Node)
              : ""}
            <button
              type="button"
              className="wb-btn"
              disabled={working || branch === null}
              onClick={() => void askForChanges()}
            >
              Ask for changes
            </button>
            <button
              type="button"
              className="wb-btn"
              disabled={branch === null}
              onClick={() => void openDiff()}
            >
              See the diff
            </button>
            {branch === null && phase === "failed"
              ? ((
                  <button type="button" className="wb-btn" onClick={() => void leaveFailed()}>
                    Back to the plan
                  </button>
                ) as Node)
              : ((
                  <button
                    type="button"
                    className="wb-btn wb-btn-danger"
                    disabled={working}
                    onClick={() => void discardBuild()}
                  >
                    Discard
                  </button>
                ) as Node)}
            <button
              type="button"
              className="wb-btn wb-btn-primary"
              disabled={working || branch === null}
              onClick={() => void keepBuild()}
            >
              Keep this app
            </button>
          </div>
        </header>
      ) as Node;
    },
  ) as unknown as Node;
}

export function BuildScreen(): Node {
  return (
    <div className="wb bs">
      <Header />
      {view(
        () => buildError.value,
        (error) =>
          error === null
            ? null
            : ((
                <p className="wb-error bs-error" role="alert">
                  {error}
                </p>
              ) as Node),
      )}
      <div className="bs-body">
        <Progress />
        <RunningApp />
      </div>
      <DiffPanel />
    </div>
  ) as Node;
}
