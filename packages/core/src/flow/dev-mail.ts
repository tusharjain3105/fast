// The dev mail catcher (PRD-151 FR5, E3). Under `fast dev` the dev server installs a
// sink and devMail.send() stores the message for Studio's Mail panel. Anywhere else it
// throws, so it can never silently swallow mail a production app meant to send.

import { currentEffect } from "./effect-scope";
import { randomBase62 } from "./ids";

export interface DevMailMessage {
  readonly to: string | readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
}

/** A caught message as Studio lists it. */
export interface DevMailRecord {
  readonly id: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string | null;
  readonly html: string | null;
  readonly at: number;
  /** The run, flow and effect that sent it; null when sent outside an effect. */
  readonly runId: string | null;
  readonly flow: string | null;
  readonly effect: string | null;
}

export interface DevMailSink {
  save(record: DevMailRecord): void;
}

let sink: DevMailSink | null = null;

/** `fast dev` installs where caught mail goes; null (the default) makes send() throw. */
export function _setDevMailSink(next: DevMailSink | null): void {
  sink = next;
}

function invalid(reason: string): Error {
  return new Error(`devMail.send(): ${reason}`);
}

function recipients(to: unknown): string[] {
  const list = typeof to === "string" ? [to] : Array.isArray(to) ? to : [];
  if (list.length === 0 || !list.every((item) => typeof item === "string" && item.trim() !== "")) {
    throw invalid("to must be an address or a list of addresses");
  }
  return list as string[];
}

function send(message: DevMailMessage): Promise<{ readonly id: string }> {
  // Async, as a provider's send is, so swapping in a real one changes no call site.
  return Promise.resolve().then(() => {
    if (sink === null) {
      throw new Error(
        "devMail.send() works only under `fast dev`, where Studio's Mail panel shows what it " +
          "sends. Send through a real mail provider (Resend, Postmark, SES...) outside development.",
      );
    }
    const to = recipients(message?.to);
    if (typeof message.subject !== "string" || message.subject.trim() === "") {
      throw invalid("subject must be text");
    }
    const text = typeof message.text === "string" ? message.text : null;
    const html = typeof message.html === "string" ? message.html : null;
    if (text === null && html === null) throw invalid("give text, html or both");
    const effect = currentEffect();
    const record: DevMailRecord = {
      id: `mail_${randomBase62(16)}`,
      to,
      subject: message.subject,
      text,
      html,
      at: Date.now(),
      runId: effect?.runId ?? null,
      flow: effect?.flow ?? null,
      effect: effect?.effect ?? null,
    };
    sink.save(record);
    return { id: record.id };
  });
}

/** Catches mail in development: `await devMail.send({ to, subject, text, html })`. */
export const devMail = { send };
