// The App area (PRD-154 step 2): the supervised dev server's app in a frame, with a route bar
// and Alt-click to pick an element for Claude. The frame reports its page and picks through
// postMessage (core/src/devtools/studio-frame.ts); there are no dev tags yet (PRD-85), so a
// pick names the element's tag and the route file of the page, not a component and line.

import { compute, matchPath, state } from "@fast/core";

import { view } from "../shared";
import { contextFor, frameOrigin, parseFrameMessage } from "./frame-message";
import { CloseIcon, ExternalIcon, ReloadIcon } from "./icons";
import {
  appPath,
  devUrl,
  type ListedRoute,
  pendingContext,
  picked,
  type PickedElement,
  routes,
  status,
} from "./state";

let frame: HTMLIFrameElement | null = null;
let shownUrl: string | null = null;
export const typedPath = state("/");

export function routeFileFor(path: string, list: readonly ListedRoute[]): string | null {
  const bare = path.split("?")[0] ?? "/";
  const pages = list.filter((route) => Object.is(route.kind, "page"));
  const exact = pages.find((route) => Object.is(route.pattern, bare));
  if (exact !== undefined) return exact.file;
  return pages.find((route) => matchPath(route.pattern, bare) !== null)?.file ?? null;
}

/** The frame's name, which a form targets to sign the app in as a dev user (PRD-154 step 4). */
export const FRAME_NAME = "studio-app";

/** Where the frame loads the app: the other loopback name, so Studio's cookie stays home. */
export function appOrigin(): string | null {
  const base = devUrl.value;
  return base === null ? null : frameOrigin(base, location.hostname);
}

export function navigate(path: string): void {
  const origin = appOrigin();
  if (origin === null || frame === null) return;
  const clean = path.startsWith("/") ? path : `/${path}`;
  frame.src = `${origin}${clean}`;
  appPath.value = clean;
}

function fromFrame(event: MessageEvent): void {
  // Only the app's own frame, at the origin Studio loaded it from, in the shapes it sends.
  if (frame === null || event.source !== frame.contentWindow) return;
  if (!Object.is(event.origin, appOrigin())) return;
  const message = parseFrameMessage(event.data);
  if (message === null) return;
  if (message.type === "location") {
    appPath.value = message.path;
    typedPath.value = message.path;
  } else if (message.type === "pick") {
    picked.value = { ...message.element, path: appPath.value };
  } else {
    window.dispatchEvent(new CustomEvent("fast-studio:cycle"));
  }
}
window.addEventListener("message", fromFrame);

function clearPick(): void {
  picked.value = null;
  const origin = appOrigin();
  if (origin !== null) frame?.contentWindow?.postMessage({ type: "clear-pick" }, origin);
}

function askAbout(element: PickedElement, text: string): void {
  const label = element.id !== null ? `${element.tag}#${element.id}` : element.tag;
  pendingContext.value = { label: `<${label.slice(0, 40)}>`, text };
  document.getElementById("ask-bar")?.focus();
}

function Inspector(): Node {
  return view(
    () => [picked.value, routes.value] as const,
    ([element, list]) => {
      if (element === null) return null;
      const file = routeFileFor(element.path, list);
      const context = contextFor({ ...element, classes: [...element.classes] }, element.path, file);
      return (
        <aside className="wb-inspector" aria-label="Selected element">
          <div className="wb-inspector-head">
            <h2>{`<${element.tag}>`}</h2>
            <button type="button" className="wb-icon-btn" aria-label="Close" onClick={clearPick}>
              <CloseIcon />
            </button>
          </div>
          <span className="wb-where">
            {file === null
              ? `${element.path} · no route file found`
              : `${file} · route of ${element.path}`}
          </span>
          <p className="mono" style="font-size: 12px; overflow-wrap: anywhere">
            {element.selector}
          </p>
          {element.text === "" ? "" : ((<p>{`"${element.text}"`}</p>) as Node)}
          <p className="wb-gap">
            The component name and its file and line need dev tags, which are not built yet
            (PRD-85).
          </p>
          <p className="wb-gap">Ask Claude about this adds exactly this to your next message:</p>
          <pre className="wb-context-preview">{context}</pre>
          <div className="wb-row">
            <button type="button" className="wb-btn" onClick={() => askAbout(element, context)}>
              Ask Claude about this
            </button>
          </div>
        </aside>
      ) as Node;
    },
  ) as unknown as Node;
}

function FrameEmpty({
  title,
  body,
  detail,
}: {
  title: string;
  body: string;
  detail?: string;
}): Node {
  return (
    <div className="wb-frame-empty" role="status">
      <strong>{title}</strong>
      <span>{body}</span>
      {detail === undefined ? "" : ((<pre>{detail}</pre>) as Node)}
    </div>
  ) as Node;
}

async function runWithoutSandbox(): Promise<void> {
  const ok = confirm(
    "Run the app's dev server without a sandbox? It runs the app's code, Claude's included, with your user's access to your files.",
  );
  if (!ok) return;
  await fetch("/api/dev/run-unsandboxed", { method: "POST" });
}

export function Frame(): Node {
  return view(
    () =>
      [
        status.value?.app.state ?? null,
        status.value?.devServer.state ?? null,
        devUrl.value,
        status.value?.devServer.sandbox?.state ?? null,
      ] as const,
    ([app, dev, url]) => {
      if (app === "no-app") {
        return FrameEmpty({
          title: "No app here yet",
          body: "This folder has no package.json. Create a Fast app here, or start Studio in one.",
        });
      }
      if (app === "no-routes") {
        return FrameEmpty({
          title: "No routes yet",
          body: "Add a routes folder with a page, or ask Claude to make one.",
        });
      }
      const sandbox = status.value?.devServer.sandbox ?? null;
      if (url === null && sandbox?.state === "unavailable") {
        return (
          <div className="wb-frame-empty" role="status">
            <strong>No sandbox for your app's dev server</strong>
            <span>
              Studio runs the app in a sandbox that keeps it away from your keys and files outside
              the app. It could not start here, so the app is not running.
            </span>
            <pre>{sandbox.reason ?? "unknown"}</pre>
            <button type="button" className="wb-btn" onClick={() => void runWithoutSandbox()}>
              Run without a sandbox
            </button>
          </div>
        ) as Node;
      }
      if (url === null) {
        const exit = status.value?.devServer.lastExit;
        if (dev === "backoff" && exit !== null && exit !== undefined) {
          return FrameEmpty({
            title: "The app stopped",
            body: "Studio restarts it on its own. Its last output is in the terminal and in Inspect.",
            detail: `exit code ${exit.code ?? "none"}${exit.signal === null ? "" : `, ${exit.signal}`}`,
          });
        }
        return FrameEmpty({ title: "Starting your app", body: "The dev server is starting." });
      }
      if (frame === null || !Object.is(shownUrl, url)) {
        frame = (
          <iframe
            title="Your running app"
            name={FRAME_NAME}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        ) as HTMLIFrameElement;
        shownUrl = url;
        frame.src = `${frameOrigin(url, location.hostname)}${appPath.value}`;
      }
      return frame;
    },
  ) as unknown as Node;
}

export function onRouteSubmit(event: Event): void {
  event.preventDefault();
  navigate(typedPath.value.trim() === "" ? "/" : typedPath.value.trim());
}

export const host = compute(() => {
  const origin = appOrigin();
  return origin === null ? "app" : new URL(origin).host;
});

/** Shown only when the app has no @fast/cli, so Studio's own runs its dev server. */
export function CliNote(): Node {
  return view(
    () => status.value?.devServer.cli ?? null,
    (cli) => {
      if (cli?.source !== "studio") return null;
      const version = cli.version === null ? "" : ` (${cli.version})`;
      return (
        <p className="wb-cli-note" role="status">
          {`The app has no @fast/cli installed, so Studio runs its dev server with its own${version}. Add @fast/cli to the app to run the version it was written for.`}
        </p>
      ) as Node;
    },
  ) as unknown as Node;
}

/** PRD-159: a security advisory for the app's @fast/* version, or a patch the lockfile lacks. */
export function SecurityNote(): Node {
  return view(
    () => (status.value?.security?.warnings ?? []).join("\n"),
    (joined) => {
      if (joined === "") return null;
      return (
        <div role="status">
          {joined.split("\n").map((line) => (
            <p className="wb-cli-note">{line}</p>
          ))}
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

export function AppArea(): Node {
  return (
    <main className="wb-app" aria-label="App">
      <div className="wb-routebar">
        <form className="wb-route" onSubmit={onRouteSubmit} aria-label="Route">
          <span className="wb-route-host">{host}</span>
          <input id="route-path" aria-label="Path" spellcheck={false} bind:value={typedPath} />
          <button
            type="button"
            className="wb-icon-btn"
            aria-label="Reload the app"
            onClick={() => navigate(appPath.value)}
          >
            <ReloadIcon />
          </button>
          <a
            className="wb-icon-btn"
            aria-label="Open the app in a new tab"
            target="_blank"
            rel="noopener noreferrer"
            href={compute(() => `${appOrigin() ?? ""}${appPath.value}`)}
          >
            <ExternalIcon />
          </a>
        </form>
        <span className="wb-viewing">
          Viewing as <strong>Everyone</strong> · roles come with the build review · hold Alt and
          click to select
        </span>
      </div>
      <CliNote />
      <SecurityNote />
      <div className="wb-frame">
        <Frame />
      </div>
      <Inspector />
    </main>
  ) as Node;
}
