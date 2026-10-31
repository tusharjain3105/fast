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

export function inDays(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Books one passenger in 3A on 12952 NDLS to BCT, pays, and answers the PNR. */
export async function bookOne(
  page: Page,
  mobile: string,
  daysAhead: number,
  name = "Pnr Tester",
): Promise<string> {
  await signInWithPassword(page, mobile, "/");
  await page.goto(`/book/12952?date=${inDays(daysAhead)}&from=NDLS&to=BCT&cls=3A&quota=GN`);
  await page.getByLabel("Name", { exact: true }).first().fill(name);
  await page.getByLabel("Age").first().fill("44");
  await page.getByLabel("Gender").first().selectOption("F");
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect(page).toHaveURL(/\/gateway\/pi_/);
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
  await expect(page.getByTestId("booking-status")).toHaveText("CONFIRMED");
  return page.url().split("/").at(-1) ?? "";
}

/** Runs a navigation and waits until the new page hydrates; Fast marks it only in the console. */
export async function untilHydrated(page: Page, navigation: () => Promise<unknown>): Promise<void> {
  const hydrated = page.waitForEvent("console", (message) =>
    message.text().includes("Fast: Hydrated"),
  );
  await navigation();
  await hydrated;
}
