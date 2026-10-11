import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ensureDom } from "../../self/src/dom";
import { buildFastEntry } from "../src/build-entry";

const repoRoot = join(import.meta.dir, "..", "..", "..", "..");

// js-framework-benchmark's own driver checks this in Chromium (`isKeyed`, the smoke
// run). This is the quick version: the built bundle, in happy-dom, does each operation.
describe("client — Fast keyed entry", () => {
  let dir = "";

  function rows(): HTMLTableRowElement[] {
    return [...document.querySelectorAll<HTMLTableRowElement>("tbody > tr")];
  }

  function click(selector: string): void {
    const element = document.querySelector<HTMLElement>(selector);
    if (element === null) throw new Error(`no ${selector}`);
    element.click();
  }

  function idOf(row: HTMLTableRowElement | undefined): string {
    return row?.querySelector("td")?.textContent ?? "";
  }

  beforeAll(async () => {
    await ensureDom();
    dir = mkdtempSync(join(tmpdir(), "fast-bench-entry-"));
    const bundle = await buildFastEntry(repoRoot, dir);
    document.body.innerHTML = "<div id='main'></div>";
    // The bundle is an IIFE that mounts into #main, as the page's <script> runs it.
    new Function(readFileSync(bundle, "utf8"))();
  });

  afterAll(() => {
    document.body.innerHTML = "";
    rmSync(dir, { recursive: true, force: true });
  });

  it("renders the six buttons with the ids the driver clicks, and the preload icon", () => {
    for (const id of ["run", "runlots", "add", "update", "clear", "swaprows"]) {
      expect(document.getElementById(id)?.tagName).toBe("BUTTON");
    }
    expect(document.querySelector("table.test-data > tbody")).not.toBeNull();
    expect(document.querySelector("span.preloadicon")).not.toBeNull();
  });

  it("run creates 1,000 rows with ids from 1 and the vanillajs cell structure", () => {
    click("#run");
    const created = rows();
    expect(created).toHaveLength(1000);
    expect(idOf(created[0])).toBe("1");
    expect(idOf(created[999])).toBe("1000");
    const cells = created[0]?.querySelectorAll("td") ?? [];
    expect([...cells].map((cell) => cell.className)).toEqual([
      "col-md-1",
      "col-md-4",
      "col-md-1",
      "col-md-6",
    ]);
    const icon = created[0]?.querySelector("td:nth-child(3) a span");
    expect(icon?.getAttribute("class")).toBe("glyphicon glyphicon-remove");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
  });

  it("update appends ' !!!' to every 10th label only", () => {
    const label = (index: number): string =>
      rows()[index]?.querySelector("td:nth-child(2) a")?.textContent ?? "";
    const before = [label(0), label(1), label(10)];
    click("#update");
    expect(label(0)).toBe(`${before[0]} !!!`);
    expect(label(1)).toBe(before[1] ?? "");
    expect(label(10)).toBe(`${before[2]} !!!`);
  });

  it("select marks one row danger, and selecting another moves it", () => {
    click("tbody > tr:nth-child(2) td:nth-child(2) a");
    expect(rows()[1]?.className).toBe("danger");
    click("tbody > tr:nth-child(3) td:nth-child(2) a");
    expect(
      rows()
        .filter((row) => row.className === "danger")
        .map(idOf),
    ).toEqual(["3"]);
  });

  it("swap exchanges rows 2 and 999 and keeps the same nodes (keyed)", () => {
    const second = rows()[1];
    const last = rows()[998];
    click("#swaprows");
    expect(rows()[1]).toBe(last);
    expect(rows()[998]).toBe(second);
  });

  it("remove deletes that row only", () => {
    const removed = idOf(rows()[1]);
    click("tbody > tr:nth-child(2) td:nth-child(3) a");
    expect(rows()).toHaveLength(999);
    expect(rows().map(idOf)).not.toContain(removed);
  });

  it("add appends 1,000 rows with fresh ids; clear empties; runlots creates 10,000", () => {
    click("#add");
    expect(rows()).toHaveLength(1999);
    expect(idOf(rows()[1998])).toBe("2000");
    click("#clear");
    expect(rows()).toHaveLength(0);
    click("#runlots");
    expect(rows()).toHaveLength(10000);
    expect(idOf(rows()[0])).toBe("2001");
    click("#clear");
  });
});
