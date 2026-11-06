// Mail for the blog's flows: one send(), a transport chosen by MAIL_TRANSPORT.
//
//   outbox  each message is printed and written to .fast/outbox/<id>.json. The default
//           outside production, and what the e2e reads as a mailbox.
//   none    nothing is sent. The default in production until you add a real transport:
//           password sign-in still works, sign-in codes and emails are switched off.
//
// To send real mail, add a transport below and set MAIL_TRANSPORT to its name. The
// README shows one for an HTTP mail API.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { env } from "../env";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** `key` is stable across retries of the same email: pass it on as an idempotency key. */
type Transport = (mail: Mail, key: string) => Promise<void>;

function outboxDir(): string {
  return env.MAIL_OUTBOX ?? join(process.cwd(), ".fast", "outbox");
}

async function writeToOutbox(mail: Mail, key: string): Promise<void> {
  const id = new Bun.CryptoHasher("sha256").update(key).digest("hex").slice(0, 24);
  const dir = outboxDir();
  mkdirSync(dir, { recursive: true });
  // Named by the key, so a retried effect rewrites its message instead of adding a second.
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...mail, key, at: Date.now() }, null, 2));
  console.log(`[mail] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
}

const transports: Record<string, Transport> = {
  outbox: writeToOutbox,
};

function transportName(): string {
  const chosen = env.MAIL_TRANSPORT;
  if (chosen !== undefined && chosen !== "") return chosen;
  return process.env.NODE_ENV === "production" ? "none" : "outbox";
}

function transport(): Transport | null {
  const name = transportName();
  if (name === "none") return null;
  const found = transports[name];
  if (found === undefined)
    throw new Error(`MAIL_TRANSPORT=${name}: no such transport in lib/mail.ts`);
  return found;
}

/** Whether mail goes anywhere: without it the flows offer no sign-in codes and send nothing. */
export function mailReady(): boolean {
  return transport() !== null;
}

export async function send(mail: Mail, options: { key?: string } = {}): Promise<void> {
  const chosen = transport();
  if (chosen === null) throw new Error("No mail transport: set MAIL_TRANSPORT (see lib/mail.ts)");
  await chosen(mail, options.key ?? crypto.randomUUID());
}

// Said once per process, since the flow bundle and the routes can each load this file.
const said = globalThis as { __blogMailNotice?: boolean };
if (said.__blogMailNotice !== true) {
  said.__blogMailNotice = true;
  if (!mailReady()) {
    console.log(
      "Mail: no transport (MAIL_TRANSPORT), so sign-in codes and emails are off; password sign-in works. See lib/mail.ts.",
    );
  } else if (transportName() === "outbox" && process.env.NODE_ENV === "production") {
    console.warn(
      "Mail: MAIL_TRANSPORT=outbox in production writes every email, sign-in codes included, to .fast/outbox and the log, and sends none. Add a real transport (lib/mail.ts).",
    );
  }
}
