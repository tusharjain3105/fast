// Fast Studio 2 (PRD-81). Authored in Fast itself, compiled on demand by the dev
// server and mounted into #studio-root. Modules import each other without
// extensions; the dev server resolves them under the Studio UI directory.

import { compute, Show } from "@fast/core";

import { DatabaseView } from "./database";
import { FlowsView } from "./flows";
import { BoltIcon, MoonIcon, SunIcon } from "./icons";
import { MailView } from "./mail";
import { PlaygroundView } from "./playground";
import { RequestsActions, RequestsView } from "./requests";
import { activeView, connected, theme, toggleTheme, type View, viewHref, VIEWS } from "./shared";
import { SignalsView } from "./signals";
import { SpeedActions, SpeedView } from "./speed";

const root = document.getElementById("studio-root");
const appName = root?.getAttribute("data-app-name") ?? "app";

function whenView(view: View, node: () => Node): Node {
  return (<Show when={compute(() => activeView.value === view)}>{node()}</Show>) as Node;
}

function TopBar(): Node {
  return (
    <header className="topbar">
      <a
        href={viewHref("requests")}
        className="brand"
        style="text-decoration: none; color: inherit"
        aria-label="Fast Studio"
      >
        <BoltIcon />
        <span className="brand-name">fast studio</span>
      </a>
      <div className="app-where mono">
        <span>{appName}</span>
        <span aria-hidden="true">/</span>
        <span className="here">{location.host}</span>
      </div>
      <nav className="views" aria-label="Studio views">
        {VIEWS.map(
          (v) =>
            (
              <a
                href={viewHref(v.id)}
                aria-current={compute(() => (activeView.value === v.id ? "page" : "false"))}
              >
                {v.label}
              </a>
            ) as Node,
        )}
      </nav>
      <div className="topbar-fill" />
      {whenView("requests", () => (<RequestsActions />) as Node)}
      {whenView("speed", () => (<SpeedActions />) as Node)}
      <div className="status" role="status">
        <span>
          <span className={compute(() => `dot ${connected.value ? "ok" : "off"}`)} />
          {compute(() => (connected.value ? "live" : "reconnecting"))}
        </span>
      </div>
      <button
        type="button"
        className="icon-btn"
        aria-label={compute(() =>
          theme.value === "dark" ? "Switch to light theme" : "Switch to dark theme",
        )}
        title="Toggle theme"
        onClick={toggleTheme}
      >
        {compute(() =>
          theme.value === "dark" ? ((<SunIcon />) as Node) : ((<MoonIcon />) as Node),
        )}
      </button>
    </header>
  ) as Node;
}

function StudioApp(): Node {
  return (
    <div className="studio">
      <TopBar />
      {whenView("requests", () => (<RequestsView />) as Node)}
      {whenView("speed", () => (<SpeedView />) as Node)}
      {whenView("playground", () => (<PlaygroundView />) as Node)}
      {whenView("signals", () => (<SignalsView />) as Node)}
      {whenView("database", () => (<DatabaseView />) as Node)}
      {whenView("flows", () => (<FlowsView />) as Node)}
      {whenView("mail", () => (<MailView />) as Node)}
    </div>
  ) as Node;
}

root?.replaceChildren(StudioApp());
