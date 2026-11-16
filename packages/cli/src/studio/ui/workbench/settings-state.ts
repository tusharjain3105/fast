// Project settings' browser state (PRD-154 step 5): what Studio last sent, the capability list,
// and one function per thing the person does. Settings arrive over the workbench socket after
// every change, so a second tab or a refresh shows the same proposal.

import { state } from "@fast/core";

import type { CapabilityView, SettingsView } from "../../settings";

export type { CapabilityView, SettingsView };

export const settings = state<SettingsView | null>(null);
export const capabilities = state<CapabilityView[]>([]);
export const settingsError = state<string | null>(null);
/** The last capability turned off: what still uses it. */
export const turnedOff = state<{ id: string; message: string; files: string[] } | null>(null);
export const addition = state("");
export const sending = state(false);

export function settingsNow(): SettingsView | null {
  return settings.value as SettingsView | null;
}

export function receiveSettings(next: SettingsView): void {
  settings.value = next;
  if (addition.value === "" && next.draft !== "") addition.value = next.draft;
}

export async function loadSettings(): Promise<void> {
  try {
    const body = (await (await fetch("/api/settings")).json()) as {
      settings: SettingsView;
      capabilities: CapabilityView[];
    };
    receiveSettings(body.settings);
    capabilities.value = body.capabilities;
  } catch {
    settingsError.value = "Studio did not answer. Is `fast studio` still running?";
  }
}

async function post<T>(path: string, body: unknown = {}): Promise<(T & { ok: true }) | null> {
  settingsError.value = null;
  try {
    const res = await fetch(`/api/settings/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json()) as { ok: boolean; error?: string } & T;
    if (!answer.ok) {
      settingsError.value = answer.error ?? `Studio answered ${res.status}`;
      return null;
    }
    return answer as T & { ok: true };
  } catch (error) {
    settingsError.value = error instanceof Error ? error.message : String(error);
    return null;
  } finally {
    void loadSettings();
  }
}

export async function propose(): Promise<void> {
  if (sending.value) return;
  sending.value = true;
  try {
    await post("propose", { text: addition.value });
  } finally {
    sending.value = false;
  }
}

export async function discardProposal(): Promise<void> {
  if ((await post("discard")) !== null) addition.value = "";
}

export async function planIt(): Promise<void> {
  await post("plan");
}

export async function backToSettings(): Promise<void> {
  await post("back");
}

export async function stopProposing(): Promise<void> {
  await post("stop");
}

export async function turnOff(id: string): Promise<void> {
  const answer = await post<{ files: string[]; message: string }>("capability", { id, on: false });
  turnedOff.value = answer === null ? null : { id, message: answer.message, files: answer.files };
}
