// Onboarding's browser state (PRD-154 step 3): the plan as Studio last sent it, and one function
// per thing the user does to it. The plan arrives over the workbench socket after every change,
// so a second tab, a refresh or a restart shows the same plan.

import { compute, state } from "@fast/core";

import type { PlanDoc } from "./plan";

export type { PlanDoc };

export const plan = state<PlanDoc | null>(null);
export const issues = state<string[]>([]);
export const actionError = state<string | null>(null);
export const busy = state(false);

/** The start screen's inputs, kept across a re-render. */
export const description = state("");
export const likeSite = state("");
export const showSite = state(false);

/** The plan as its own type: a signal hands its value back read-only. */
export function planNow(): PlanDoc | null {
  return plan.value as PlanDoc | null;
}

export const status = compute(() => plan.value?.status ?? "start");

export function receivePlan(next: PlanDoc, nextIssues: string[]): void {
  plan.value = next;
  issues.value = nextIssues;
}

export async function loadPlan(): Promise<void> {
  try {
    const res = await fetch("/api/plan");
    const body = (await res.json()) as { plan: PlanDoc; issues: string[] };
    receivePlan(body.plan, body.issues);
    if (description.value === "" && body.plan.description !== "") {
      description.value = body.plan.description;
    }
  } catch {
    actionError.value = "Studio did not answer. Is `fast studio` still running?";
  }
}

/** Posts to the plan API; the new plan comes back over the socket. Returns the body or null. */
export async function act<T extends object>(
  path: string,
  body: unknown,
): Promise<(T & { ok: true }) | null> {
  actionError.value = null;
  try {
    const res = await fetch(`/api/plan/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json()) as { ok: boolean; error?: string } & T;
    if (!answer.ok) {
      actionError.value = answer.error ?? `Studio answered ${res.status}`;
      return null;
    }
    // The socket also brings it, but a closed socket must not leave the page stale.
    void loadPlan();
    return answer as T & { ok: true };
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error);
    return null;
  }
}

/** The choice being sent: its card shows it chosen and takes no other click until Studio answers. */
export const answering = state<{ question: string; choice: string } | null>(null);

export async function answerQuestion(
  question: string,
  choice: { option: string } | { later: true },
): Promise<void> {
  if (answering.value !== null) return;
  answering.value = { question, choice: "option" in choice ? choice.option : "later" };
  try {
    // Held until the new plan is in, so the answered card never takes a click again.
    if ((await act("answer", { question, ...choice })) !== null) await loadPlan();
  } finally {
    answering.value = null;
  }
}

export async function startPlanning(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await act("start", {
      description: description.value,
      likeSite: showSite.value && likeSite.value.trim() !== "" ? likeSite.value : null,
    });
  } finally {
    busy.value = false;
  }
}

export async function attachFile(file: File): Promise<void> {
  actionError.value = null;
  try {
    const res = await fetch(`/api/plan/attachments?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
    });
    const answer = (await res.json()) as { ok: boolean; error?: string };
    if (!answer.ok) actionError.value = answer.error ?? `Studio answered ${res.status}`;
    await loadPlan();
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : String(error);
  }
}

export const buildResult = state<{
  ready: boolean;
  issues: string[];
  message: string | null;
} | null>(null);

export async function buildIt(): Promise<void> {
  const answer = await act<{ ready: boolean; issues: string[]; message: string | null }>(
    "build",
    {},
  );
  buildResult.value = answer;
}
