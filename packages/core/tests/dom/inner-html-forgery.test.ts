import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { announce } from "../../src/dom/step-focus";
import { _fastDataScript, _fastElementById, trustedHtml } from "../../src/dom/trusted-html";
import { flowClient } from "../../src/flow/client-handle";
import {
  _readBootState,
  _readHydrationValue,
  _resetBootState,
  _setSSR,
} from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { _splitStateScript, renderToString } from "../../src/ssr/render";

// PRD-163 task 2 review: content inside innerHTML can carry an element with the id
// of one Fast emits itself. It comes before Fast's own script in the document, so a
// reader using getElementById would take the forged one.

const FORGED_STATE =
  '<script id="fast-state" type="application/json">{"k":"forged","flow:f":{"step":"x"}}</script>';
const REAL_STATE = '<script id="fast-state" type="application/json">{"k":"real"}</script>';

function page(trusted: string, after = ""): void {
  document.body.innerHTML = `<div id="root"><div data-fast-html>${trusted}</div></div>${after}`;
}

describe("Fast's readers: forged elements inside innerHTML content", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetBootState();
  });
  afterEach(() => {
    _setSSR(true);
    _resetBootState();
    document.body.innerHTML = "";
  });

  it("flow state: a forged fast-flow-state inside trusted HTML is not the server's", () => {
    page(
      '<script type="application/json" id="fast-flow-state">{"flow:f":{"step":"x"}}</script>' +
        '<div id="fast-state">{"flow:f":{"step":"x"}}</div>',
    );
    expect(() => flowClient("f").use()).toThrow(/without the server's state/);
  });

  it("_fastDataScript: skips a forged script and finds Fast's own", () => {
    page(FORGED_STATE, REAL_STATE);
    expect(_fastDataScript("fast-state")?.textContent).toBe('{"k":"real"}');
  });

  it("_fastDataScript: a forged div with the id is never Fast's script", () => {
    document.body.innerHTML = `<div id="fast-state">{"k":"forged"}</div>${REAL_STATE}`;
    expect(_fastDataScript("fast-state")?.textContent).toBe('{"k":"real"}');
  });

  it("_fastDataScript: only a forged one: none", () => {
    page(FORGED_STATE);
    expect(_fastDataScript("fast-state")).toBeNull();
  });

  it("boot state: read from Fast's script, not the forged one before it", () => {
    page(FORGED_STATE, REAL_STATE);
    expect(_readBootState("k")).toBe("real");
  });

  it("boot state: only a forged script: nothing", () => {
    page(FORGED_STATE);
    expect(_readBootState("k")).toBeUndefined();
  });

  it("hydrateApp: hydrates from Fast's state, not the forged one", () => {
    const html = '<script id="fast-state" type="application/json">{"k":"forged"}</script>';
    document.body.innerHTML = `<div id="root"><div data-fast-html>${html}</div></div>` + REAL_STATE;
    hydrateApp(() => h("div", { innerHTML: trustedHtml(html) }) as Node);
    expect(_readHydrationValue("k")).toBe("real");
  });

  it("step announcer: a forged region inside trusted HTML is not used", async () => {
    page('<div id="fast-step-announcer">forged</div>');
    announce("Step two");
    await new Promise((resolve) => setTimeout(resolve, 80));
    const forged = document.querySelector("[data-fast-html] #fast-step-announcer");
    expect(forged?.textContent).toBe("forged");
    const real = _fastElementById("fast-step-announcer");
    expect(real).not.toBe(forged);
    expect(real?.textContent).toBe("Step two");
  });

  it("_fastElementById: skips an element inside trusted HTML", () => {
    page('<div id="__fast-mini-studio"></div>');
    expect(document.getElementById("__fast-mini-studio")).not.toBeNull();
    expect(_fastElementById("__fast-mini-studio")).toBeNull();
  });
});

describe("Fast's server scans: a forged state script inside innerHTML content", () => {
  it("_splitStateScript: takes only the script that ends the render", async () => {
    const html = await renderToString(
      () => h("div", { innerHTML: trustedHtml(FORGED_STATE) }) as Node,
      {
        state: { k: "real" },
      },
    );
    const { markup, stateJson } = _splitStateScript(html);
    expect(JSON.parse(stateJson as string)).toEqual({ k: "real" });
    expect(markup).toContain(FORGED_STATE);
  });

  it("_splitStateScript: an unclosed forged script cannot swallow Fast's", async () => {
    const forged = '<script id="fast-state" type="application/json">{"k":';
    const html = await renderToString(() => h("div", { innerHTML: trustedHtml(forged) }) as Node, {
      state: { k: "real" },
    });
    expect(JSON.parse(_splitStateScript(html).stateJson as string)).toEqual({ k: "real" });
  });

  it("_splitStateScript: no state script: the markup unchanged", () => {
    expect(_splitStateScript("<p>x</p>")).toEqual({ markup: "<p>x</p>", stateJson: null });
  });
});
