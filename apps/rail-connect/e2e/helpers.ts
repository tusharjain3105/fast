import { expect, type Page } from "@playwright/test";

/** The latest SMS to a number, from the dev-only outbox endpoint. */
export async function latestSms(page: Page, mobile: string): Promise<string> {
  let body = "";
  await expect(async () => {
    const response = await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(mobile)}`);
    const messages = (await response.json()) as { body: string }[];
    body = messages[0]?.body ?? "";
    expect(body).not.toBe("");
  }).toPass({ timeout: 5000 });
  return body;
}

export function codeIn(sms: string): string {
  return /\b(\d{6})\b/.exec(sms)?.[1] ?? "";
}

export async function signInWithPassword(page: Page, mobile: string, next = "/"): Promise<void> {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Mobile number or email").fill(mobile);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${next.replace(/[/?]/g, "\\$&")}$`));
}
