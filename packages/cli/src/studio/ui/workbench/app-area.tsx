// The App area (PRD-154 step 2): the supervised dev server's app in a frame, with a route bar
// and Alt-click to pick an element for Claude. The frame reports its page and picks through
// postMessage (core/src/devtools/studio-frame.ts); there are no dev tags yet (PRD-85), so a
// pick names the element's tag and the route file of the page, not a component and line.

import { compute, matchPath, state } from "@fast/core";

import { view } from "../shared";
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
const typedPath = state("/");

export function routeFileFor(path: string, list: readonly ListedRoute[]): string | null {
  const bare = path.split("?")[0] ?? "/";
  const pages = list.filter((route) => Object.is(route.kind, "page"));
  const exact = pages.find((route) => Object.is(route.pattern, bare));
  if (exact !== undefined) return exact.file;
  return pages.find((route) => matchPath(route.pattern, bare) !== null)?.file ?? null;
}

function navigate(path: string): void {
  const base = devUrl.value;
  if (base === null || frame === null) return;
  const clean = path.startsWith("/") ? path : `/${path}`;
  shownUrl = base;
  frame.src = `${base}${clean}`;
  appPath.value = clean;
}

function fromFrame(event: MessageEvent): void {
  const base = devUrl.value;
  if (base === null || !Object.is(event.origin, new URL(base).origin)) return;
  const data = event.data as {
    source?: string;
    type?: string;
    path?: string;
    element?: PickedElement;
    key?: string;
  };
  if (data?.source !== "fast-app") return;
  if (data.type === "location" && typeof data.path === "string") {
    appPath.value = data.path;
    typedPath.value = data.path;
  } else if (data.type === "pick" && data.element !== undefined) {
    picked.value = { ...data.element, path: appPath.value };
  } else if (data.type === "key" && data.key === "mod+j") {
    window.dispatchEvent(new CustomEvent("fast-studio:cycle"));
  }
}
window.addEventListener("message", fromFrame);

function clearPick(): void {
  picked.value = null;
  const base = devUrl.value;
  if (base !== null)
    frame?.contentWindow?.postMessage({ type: "clear-pick" }, new URL(base).origin);
}

function askAbout(element: PickedElement, file: string | null): void {
  const label = element.id !== null ? `${element.tag}#${element.id}` : element.tag;
  pendingContext.value = {
    label: `<${label}>`,
    text: [
      `The user selected an element on ${element.path} in the running app:`,
      `<${element.tag}> ${element.selector}${element.text === "" ? "" : `, text "${element.text}"`}.`,
      file === null ? "" : `The page's route file is ${file}.`,
    ]
      .filter((line) => line !== "")
      .join(" "),
  };
  document.getElementById("ask-bar")?.focus();
}

function Inspector(): Node {
  return view(
    () => [picked.value, routes.value] as const,
    ([element, list]) => {
      if (element === null) return null;
      const file = routeFileFor(element.path, list);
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
          <div className="wb-row">
            <button type="button" className="wb-btn" onClick={() => askAbout(element, file)}>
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

function Frame(): Node {
  return view(
    () =>
      [
        status.value?.app.state ?? null,
        status.value?.devServer.state ?? null,
        devUrl.value,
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
        frame = (<iframe title="Your running app" />) as HTMLIFrameElement;
        shownUrl = url;
        frame.src = `${url}${appPath.value}`;
      }
      return frame;
    },
  ) as unknown as Node;
}

function onRouteSubmit(event: Event): void {
  event.preventDefault();
  navigate(typedPath.value.trim() === "" ? "/" : typedPath.value.trim());
}

const host = compute(() => {
  const url = devUrl.value;
  return url === null ? "app" : new URL(url).host;
});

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
            href={compute(() => `${devUrl.value ?? ""}${appPath.value}`)}
          >
            <ExternalIcon />
          </a>
        </form>
        <span className="wb-viewing">
          Viewing as <strong>Everyone</strong> · roles come with the build review · hold Alt and
          click to select
        </span>
      </div>
      <div className="wb-frame">
        <Frame />
      </div>
      <Inspector />
    </main>
  ) as Node;
}
