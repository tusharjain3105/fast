// Every SMS and email the app sends goes through here. v1 has one transport, the outbox:
// a table (read by the admin console and the e2e mailbox) plus a console line. A real
// provider (MSG91, SES) is another transport chosen in configs/providers.config.ts.
import db from "../../../db";

export interface SendOptions {
  /** Stable across retries of the same message: a retried flow effect writes once. */
  key: string;
}

function write(
  channel: "sms" | "email",
  recipient: string,
  subject: string | null,
  body: string,
  key: string,
): void {
  db._db.run(
    `INSERT INTO outbox (channel, recipient, subject, body, key, created_at)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (key) DO NOTHING`,
    [channel, recipient, subject, body, key, Date.now()],
  );
  console.log(`[notify] ${channel} to ${recipient}: ${subject ?? body}`);
}

export const notify = {
  async sms(to: string, text: string, options: SendOptions): Promise<void> {
    write("sms", to, null, text, options.key);
  },
  async email(to: string, subject: string, text: string, options: SendOptions): Promise<void> {
    write("email", to, subject, text, options.key);
  },
};

/** Whether codes can be sent at all; false would switch the login flow to passwords only. */
export function notifyReady(): boolean {
  return true;
}
