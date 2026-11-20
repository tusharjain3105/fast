// Fast Studio's workbench (PRD-154 step 2), served by `fast studio` at /. One shell for every
// area, a Proof chip, and Claude as a bar, a sidebar or full screen (Bar / Side / Full, Cmd J).

import { compute, Show, state } from "@fast/core";
import { mountApp } from "@fast/core/client";

import { Onboarding } from "../onboarding/onboarding";
import { loadPlan } from "../onboarding/state";
import { ms, view } from "../shared";
import { AppArea } from "./app-area";
import { ComingArea, InspectArea } from "./areas";
import { BuildScreen } from "./build";
import { build, loadBuild } from "./build-state";
import { ClaudeBar, ClaudeFull, ClaudeSide } from "./claude";
import { HistoryArea } from "./history";
import { LogoIcon } from "./icons";
import { TabCount } from "./live";
import { SettingsArea } from "./settings";
import { loadSettings, settings } from "./settings-state";
import {
  appName,
  type Area,
  area,
  areaHref,
  AREAS,
  checkHeaders,
  connect,
  cycleSize,
  git,
  initGit,
  initialAppState,
  loadGit,
  loadRoutes,
  loadThreads,
  pageHeaders,
  pageTrace,
  refreshClaude,
  setSize,
  size,
  SIZES,
  status,
} from "./state";

function when(test: () => boolean, node: () => Node): Node {
  return (<Show when={compute(test)}>{node()}</Show>) as Node;
}

// ---------------------------------------------------------------------------
// Proof: security headers and the page's server time
// ---------------------------------------------------------------------------
function Proof(): Node {
  return view(
    () => [pageTrace.value, pageHeaders.value] as const,
    ([trace, headers]) => {
      if (trace !== null && !Object.is(headers?.traceId, trace.id)) void checkHeaders(trace);
      const known = trace !== null && Object.is(headers?.traceId, trace.id);
      const on = known && headers?.on === true;
      const text =
        trace === null
          ? "Proof · open a page"
          : `Proof · headers ${known ? (on ? "on" : "off") : "…"} · ${ms(trace.durationMs)}`;
      const label =
        trace === null
          ? "Proof: no page measured yet. Open Inspect"
          : `Proof: security headers ${known ? (on ? "on" : `off, missing ${headers?.missing.join(", ")}`) : "being checked"}, server time ${ms(trace.durationMs)} for ${trace.path}. Open Inspect`;
      return (
        <a
          className="wb-proof"
          href={areaHref("inspect")}
          data-tone={trace === null || !known ? "none" : on ? "ok" : "warn"}
          aria-label={label}
        >
          {text}
        </a>
      ) as Node;
    },
  ) as unknown as Node;
}

function TopBar(): Node {
  return (
    <header className="wb-top">
      <div className="wb-brand">
        <LogoIcon />
        <span className="wb-brand-name">{compute(() => status.value?.app.name ?? appName)}</span>
      </div>
      <nav className="wb-nav" aria-label="Studio areas">
        {AREAS.map(
          (a) =>
            (
              <a
                href={areaHref(a.id)}
                aria-current={compute(() => (Object.is(area.value, a.id) ? "page" : "false"))}
              >
                {a.label}
              </a>
            ) as Node,
        )}
      </nav>
      <div className="wb-top-right">
        <TabCount />
        <Proof />
        <div className="wb-size" role="group" aria-label="Claude size, Cmd J">
          {SIZES.map(
            (s) =>
              (
                <button
                  type="button"
                  aria-label={s.name}
                  aria-pressed={compute(() => (Object.is(size.value, s.id) ? "true" : "false"))}
                  onClick={() => setSize(s.id)}
                >
                  {s.label}
                </button>
              ) as Node,
          )}
        </div>
      </div>
    </header>
  ) as Node;
}

// ---------------------------------------------------------------------------
// The one-time offer to set up git, without which nothing is checkpointed
// ---------------------------------------------------------------------------
const BANNER_KEY = "fast-studio-git-banner";
const bannerHidden = state(
  ((): boolean => {
    try {
      return localStorage.getItem(`${BANNER_KEY}:${appName}`) === "hidden";
    } catch {
      return false;
    }
  })(),
);
const gitError = state<string | null>(null);

function hideBanner(): void {
  bannerHidden.value = true;
  try {
    localStorage.setItem(`${BANNER_KEY}:${appName}`, "hidden");
  } catch {
    // Storage refused: hidden for this tab only.
  }
}

function GitBanner(): Node {
  return view(
    () => [git.value, bannerHidden.value, gitError.value] as const,
    ([info, hidden, error]) => {
      if (info === null || info.repo || hidden) return null;
      return (
        <div className="wb-banner" role="region" aria-label="Checkpoints">
          <p>
            This app is not a git repository, so Studio cannot save a checkpoint before Claude
            changes it, and there is no undo. Set up git to turn checkpoints on.
          </p>
          <button
            type="button"
            className="wb-btn wb-btn-primary"
            onClick={async () => {
              gitError.value = await initGit();
            }}
          >
            Set up git
          </button>
          <button type="button" className="wb-btn" onClick={hideBanner}>
            Not now
          </button>
          {error === null ? "" : ((<span role="alert">{error}</span>) as Node)}
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

function AreaView(): Node {
  const one = (id: Area, node: () => Node): Node => when(() => Object.is(area.value, id), node);
  return (
    <div className="wb-main">
      {one("app", () => (<AppArea />) as Node)}
      {one("inspect", () => (<InspectArea />) as Node)}
      {one("history", () => (<HistoryArea />) as Node)}
      {one("settings", () => (<SettingsArea />) as Node)}
      {(["map", "data", "flows"] as const).map((id) =>
        one(id, () => (<ComingArea id={id} />) as Node),
      )}
    </div>
  ) as Node;
}

function Workbench(): Node {
  return (
    <div className="wb" data-size={size}>
      <TopBar />
      <GitBanner />
      <div className="wb-body">
        <AreaView />
        {when(
          () => size.value === "side",
          () => (<ClaudeSide />) as Node,
        )}
        {when(
          () => size.value === "full",
          () => (<ClaudeFull proof={() => (<Proof />) as Node} />) as Node,
        )}
      </div>
      {when(
        () => size.value === "bar",
        () => (<ClaudeBar />) as Node,
      )}
    </div>
  ) as Node;
}

function onKey(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "j") {
    event.preventDefault();
    cycleSize();
  }
}
window.addEventListener("keydown", onKey);
// The app frame forwards its own Cmd J, since a key pressed in it never reaches this page.
window.addEventListener("fast-studio:cycle", () => cycleSize());

// A folder with no app yet, or the untouched base `bun create fast --studio` wrote, gets onboarding
// instead of the workbench. A build in progress or waiting to be kept gets the build screen; asking
// it for changes, or a Settings proposal put into the plan, the plan again.
const noApp = compute(() => {
  const app = status.value?.app;
  if (app === undefined) return initialAppState === "no-app";
  return app.state === "no-app" || app.fresh === true;
});
const screen = compute((): "build" | "onboarding" | "workbench" => {
  const current = build.value;
  if (current !== null && current.phase !== "changes") return "build";
  if (current !== null || noApp.value || settings.value?.extending) return "onboarding";
  return "workbench";
});

function Root(): Node {
  return (
    <div style="display: contents">
      {view(
        () => screen.value,
        (which) =>
          which === "build"
            ? BuildScreen()
            : which === "onboarding"
              ? // Onboarding is itself a view; in an element it renders when the screen switches to it.
                ((<div style="display: contents">{Onboarding()}</div>) as Node)
              : Workbench(),
      )}
    </div>
  ) as Node;
}

// Mounted as an app, so each view's rebuild disposes the views and bindings it made before:
// built outside a cleanup scope, every plan update would leave the old ones subscribed.
const mountPoint = document.getElementById("studio-root");
if (mountPoint !== null) mountApp(Root, mountPoint);
connect();
void refreshClaude();
void loadThreads();
void loadGit();
void loadRoutes();
void loadPlan();
void loadBuild();
void loadSettings();
// The capability list reads the app's files, so it is read again each time Settings opens.
window.addEventListener("hashchange", () => {
  if (area.value === "settings") void loadSettings();
});
