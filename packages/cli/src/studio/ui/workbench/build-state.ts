// The build screen's browser state (PRD-154 step 4): the build as Studio last sent it, the role
// the app frame is signed in as, the diff, and one function per thing the person does.

import { state } from "@fast/core";

import type { DiffFile } from "../../build-git";
import type { BuildState } from "../../build-service";
import { SIGN_IN_PATH } from "../sign-in-path";

export type { BuildState, DiffFile };

export const build = state<BuildState | null>(null);
export const buildLoaded = state(false);
export const buildError = state<string | null>(null);
/** The role the frame is signed in as; null is everyone (signed out). */
export const viewingAs = state<string | null>(null);
export const diffOpen = state(false);
export const diffFiles = state<DiffFile[] | null>(null);
export const patchShown = state<{ path: string; patch: string } | null>(null);
export const narrow = state(false);

/** The build as its own type: a signal hands its value back read-only. */
export function buildNow(): BuildState | null {
  return build.value as BuildState | null;
}

export function receiveBuild(next: BuildState | null): void {
  build.value = next;
  buildLoaded.value = true;
  if (next === null) {
    diffOpen.value = false;
    viewingAs.value = null;
  }
}

export async function loadBuild(): Promise<void> {
  try {
    const body = (await (await fetch("/api/build")).json()) as { build: BuildState | null };
    receiveBuild(body.build);
  } catch {
    buildLoaded.value = true;
  }
}

async function post<T>(path: string, body: unknown = {}): Promise<(T & { ok: true }) | null> {
  buildError.value = null;
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json()) as { ok: boolean; error?: string } & T;
    if (!answer.ok) {
      buildError.value = answer.error ?? `Studio answered ${res.status}`;
      return null;
    }
    return answer as T & { ok: true };
  } catch (error) {
    buildError.value = error instanceof Error ? error.message : String(error);
    return null;
  }
}

export async function keepBuild(): Promise<boolean> {
  const answer = await post<{ how: string }>("/api/build/keep");
  if (answer !== null) await loadBuild();
  return answer !== null;
}

export async function discardBuild(): Promise<void> {
  if (!confirm("Discard this build? Its branch and everything on it is deleted.")) return;
  if ((await post("/api/build/discard")) !== null) await loadBuild();
}

/** A build that stopped before it had a branch: nothing to discard, so straight back to the plan. */
export async function leaveFailed(): Promise<void> {
  if ((await post("/api/build/discard")) !== null) await loadBuild();
}

export async function askForChanges(): Promise<void> {
  if ((await post("/api/build/changes")) !== null) await loadBuild();
}

/** No sandbox on this machine: the checks run on the person's word, without one. */
export async function runChecksUnsandboxed(): Promise<void> {
  const ok = confirm(
    "Run the checks without a sandbox? They run the code Claude wrote with your user's access to files and the network.",
  );
  if (!ok) return;
  if ((await post("/api/build/run-checks")) !== null) await loadBuild();
}

export async function backToBuild(): Promise<void> {
  if ((await post("/api/build/back")) !== null) await loadBuild();
}

export async function stopBuild(): Promise<void> {
  await post("/api/build/stop");
}

export async function openDiff(): Promise<void> {
  diffOpen.value = true;
  patchShown.value = null;
  diffFiles.value = null;
  try {
    const body = (await (await fetch("/api/build/diff")).json()) as {
      ok: boolean;
      files?: DiffFile[];
      error?: string;
    };
    if (!body.ok) buildError.value = body.error ?? "The diff could not be read.";
    diffFiles.value = body.files ?? [];
  } catch (error) {
    buildError.value = error instanceof Error ? error.message : String(error);
    diffFiles.value = [];
  }
}

export async function showPatch(path: string): Promise<void> {
  const res = await fetch(`/api/build/patch?path=${encodeURIComponent(path)}`);
  const body = (await res.json()) as { ok: boolean; patch?: string; error?: string };
  patchShown.value = { path, patch: body.ok ? (body.patch ?? "") : (body.error ?? "") };
}

/**
 * Signs the app frame in as `role` (null: signed out) through the dev server's sign-in path, with
 * a one-time ticket from Studio, then lands on `path`.
 */
export async function signInFrame(
  role: string | null,
  path: string,
  target: { origin: string; frameName: string },
): Promise<void> {
  const answer = await post<{ ticket: string }>("/api/build/sign-in", { role });
  if (answer === null) return;
  const form = document.createElement("form");
  form.method = "post";
  form.action = `${target.origin}${SIGN_IN_PATH}`;
  form.target = target.frameName;
  form.style.display = "none";
  for (const [name, value] of [
    ["ticket", answer.ticket],
    ["next", path],
  ]) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name as string;
    input.value = value as string;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
  viewingAs.value = role;
}
