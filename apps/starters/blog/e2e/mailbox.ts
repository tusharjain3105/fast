// The e2e's mailbox: lib/mail.ts writes each message to .fast/outbox under fast dev.
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, type Page } from "@playwright/test";

export interface Message {
  to: string;
  subject: string;
  text: string;
  at: number;
}

const OUTBOX = resolve(dirname(fileURLToPath(import.meta.url)), "..", ".fast", "outbox");

export function clearOutbox(): void {
  rmSync(OUTBOX, { recursive: true, force: true });
}

export function messagesTo(to: string): Message[] {
  if (!existsSync(OUTBOX)) return [];
  return readdirSync(OUTBOX)
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(readFileSync(join(OUTBOX, file), "utf8")) as Message)
    .filter((message) => message.to === to)
    .sort((a, b) => a.at - b.at);
}

/** Waits for the newest message to `to` whose subject matches, sent after `since`. */
export async function waitForMail(to: string, subject: RegExp, since: number): Promise<Message> {
  let found: Message | undefined;
  await expect
    .poll(
      () => {
        found = messagesTo(to)
          .filter((message) => message.at >= since && subject.test(message.subject))
          .at(-1);
        return found !== undefined;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  return found as Message;
}

export function codeIn(message: Message): string {
  const code = /\b(\d{6})\b/.exec(message.subject)?.[1];
  if (code === undefined) throw new Error(`no code in "${message.subject}"`);
  return code;
}

export function linkIn(message: Message): string {
  const link = /https?:\/\/\S+\/_fast\/link\/\S+/.exec(message.text)?.[0];
  if (link === undefined) throw new Error(`no link in "${message.text}"`);
  return link;
}

/** Signs in through the login flow, typing the emailed code when the device is new. */
export async function signIn(page: Page, email: string, password: string): Promise<void> {
  const since = Date.now();
  await page.goto("/login");
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-continue").click();
  await expect(page.getByTestId("login-step")).toHaveText("Enter your password");
  await page.getByTestId("login-password").fill(password);
  await page.getByTestId("login-signin").click();
  const code = page.getByRole("heading", { name: "Check your email" });
  const user = page.getByTestId("nav-user");
  // The nav renders nav-user only once signed in, so check it is there before reading it.
  const signedIn = async (): Promise<boolean> =>
    (await user.isVisible()) && (await user.textContent()) === email;
  await expect.poll(async () => (await code.isVisible()) || (await signedIn())).toBe(true);
  if (await code.isVisible()) {
    const mail = await waitForMail(email, /sign-in code/, since);
    await page.getByTestId("login-code").fill(codeIn(mail));
    await page.getByTestId("login-verify").click();
  }
  await expect(user).toHaveText(email);
}

/**
 * Signs up a new account and returns its email: its first device needs no code, so
 * specs that only need someone signed in send no mail and stay clear of the code limit.
 */
export async function signUp(page: Page, name = "author"): Promise<string> {
  const email = `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@fast.dev`;
  await page.goto("/login");
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-continue").click();
  await expect(page.getByTestId("login-step")).toHaveText("Create your account");
  await page.getByTestId("login-password").fill("password123");
  await page.getByTestId("login-create").click();
  await expect(page.getByTestId("nav-user")).toHaveText(email);
  return email;
}
