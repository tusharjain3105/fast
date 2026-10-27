import { type APIRequestContext, expect, request as newRequest, test } from "@playwright/test";

import { codeIn, linkIn, messagesTo, signIn, signUp, waitForMail } from "./mailbox";

// PRD-150: the blog's sign-in is a flow (flows/login.flow.ts). Mail goes to .fast/outbox.

interface Answer {
  state: string;
  errors: Record<string, string>;
}

let eventCount = 0;

// A page event as the handle sends it: JSON, with a fresh event id and the shown state.
async function send(
  api: APIRequestContext,
  event: string,
  state: string,
  input: Record<string, unknown>,
): Promise<Answer> {
  eventCount++;
  const eventId = `e2e${Date.now()}x${eventCount}`.padEnd(24, "0");
  const res = await api.post(`/_fast/flow/login/${event}`, { data: { eventId, state, input } });
  return (await res.json()) as Answer;
}

// N browsers (cookie jars), each on the password step for `email`.
async function onPasswordStep(
  baseURL: string,
  email: string,
  n: number,
): Promise<APIRequestContext[]> {
  const browsers: APIRequestContext[] = [];
  for (let index = 0; index < n; index++) {
    const api = await newRequest.newContext({ baseURL });
    expect((await send(api, "submit", "identify", { email })).state).toBe("password");
    browsers.push(api);
  }
  return browsers;
}

function fresh(name: string): string {
  return `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@fast.dev`;
}

test.describe("Fast Blog - sign in as a flow", () => {
  test("sign up: an unknown email chooses a password, is signed in and welcomed", async ({
    page,
  }) => {
    const email = fresh("newbie");
    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill(email);
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Create your account");
    await expect(page).toHaveTitle("Create your account | Blog");

    await page.getByTestId("login-password").fill("abc");
    await page.getByTestId("login-create").click();
    await expect(page.getByTestId("login-error")).toHaveText(
      "A password needs 6 or more characters.",
    );
    await page.getByTestId("login-password").fill("hunter2x");
    await page.getByTestId("login-create").click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("nav-user")).toHaveText(email);
    await expect(page.getByTestId("nav-new")).toBeVisible();
    await waitForMail(email, /^Welcome/, since);
    // The first device of a new account gets no "was this you?" email.
    expect(messagesTo(email).some((m) => /New sign-in/.test(m.subject))).toBe(false);
  });

  test("a bad email shows the schema's message under the field", async ({ page }) => {
    await page.goto("/login");
    // The browser's own check passes "ada@localhost"; the schema wants a dotted domain.
    await page.getByTestId("login-email").fill("ada@localhost");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-error")).toHaveText("Enter a valid email address.");
    await expect(page.getByTestId("login-step")).toHaveText("Sign in");
  });

  test("new device: the right password asks for the emailed code; a known device does not", async ({
    page,
  }) => {
    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill("demo@fast.dev");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Enter your password");
    await page.getByTestId("login-password").fill("password123");
    await page.getByTestId("login-signin").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");

    const mail = await waitForMail("demo@fast.dev", /sign-in code/, since);
    await page.getByTestId("login-code").fill("000000");
    await page.getByTestId("login-verify").click();
    await expect(page.getByTestId("login-error")).toHaveText(
      "That code is not right, 4 tries left",
    );
    await expect(page.getByTestId("login-code")).toHaveValue("000000");

    await page.getByTestId("login-code").fill(codeIn(mail));
    await page.getByTestId("login-verify").click();
    await expect(page.getByTestId("nav-user")).toHaveText("demo@fast.dev");
    await waitForMail("demo@fast.dev", /New sign-in/, since);

    // Signed out and back in on the same browser: the device is known, the password is enough.
    await page.getByTestId("logout-btn").click();
    await expect(page.getByTestId("nav-login")).toBeVisible();
    await page.goto("/login");
    await page.getByTestId("login-email").fill("demo@fast.dev");
    await page.getByTestId("login-continue").click();
    await page.getByTestId("login-password").fill("password123");
    await page.getByTestId("login-signin").click();
    await expect(page.getByTestId("nav-user")).toHaveText("demo@fast.dev");
  });

  test("an account that prefers codes signs in with the emailed code alone", async ({ page }) => {
    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill("codes@fast.dev");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");
    const mail = await waitForMail("codes@fast.dev", /sign-in code/, since);
    await page.getByTestId("login-code").fill(codeIn(mail));
    await page.getByTestId("login-verify").click();
    await expect(page.getByTestId("nav-user")).toHaveText("codes@fast.dev");
  });

  test("U1: a refresh on the code step renders the code step, already on the server", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByTestId("login-email").fill("otp@fast.dev");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");

    const response = await page.reload();
    const html = (await response?.text()) ?? "";
    expect(html).toContain("Check your email");
    expect(html).not.toContain("New here?");
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");
    await expect(page).toHaveTitle("Check your email | Blog");
  });

  test("resend: one new code, then a countdown until it may be sent again", async ({ page }) => {
    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill("otp@fast.dev");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");
    await waitForMail("otp@fast.dev", /sign-in code/, since);

    const resend = page.getByTestId("login-resend");
    await expect(resend).toHaveText("Send a new code");
    await resend.click();
    await expect(resend).toHaveText(/^Resend in (30|29|28)s$/);
    await expect(resend).toBeDisabled();
    await expect.poll(() => messagesTo("otp@fast.dev").filter((m) => m.at >= since).length).toBe(2);

    // The newest code works; the first one was replaced.
    const latest = await waitForMail("otp@fast.dev", /sign-in code/, since);
    await page.getByTestId("login-code").fill(codeIn(latest));
    await page.getByTestId("login-verify").click();
    await expect(page.getByTestId("nav-user")).toHaveText("otp@fast.dev");
  });

  test("five wrong passwords lock the address for 15 minutes, whatever the run, with one email", async ({
    page,
  }) => {
    const email = await signUp(page, "locked");
    await page.getByTestId("logout-btn").click();
    await expect(page.getByTestId("nav-login")).toBeVisible();

    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill(email);
    await page.getByTestId("login-continue").click();
    for (let left = 4; left >= 1; left--) {
      await page.getByTestId("login-password").fill("wrong");
      await page.getByTestId("login-signin").click();
      await expect(page.getByTestId("login-error")).toHaveText(
        `Wrong password, ${left} ${left === 1 ? "try" : "tries"} left`,
      );
    }
    // Going back to the email step does not reset the count: it is kept per address.
    await page.getByTestId("login-back").click();
    await expect(page.getByTestId("login-step")).toHaveText("Sign in");
    await page.getByTestId("login-email").fill(email);
    await page.getByTestId("login-continue").click();
    await page.getByTestId("login-password").fill("wrong");
    await page.getByTestId("login-signin").click();
    await expect(page.getByTestId("login-step")).toHaveText("Too many tries");
    await expect(page.getByTestId("login-locked")).toContainText("Try again in 15 minutes");
    await page.reload();
    await expect(page.getByTestId("login-step")).toHaveText("Too many tries");

    // Nor does a fresh browser: the address is locked, not the run.
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByTestId("login-email").fill(email);
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Too many tries");

    await waitForMail(email, /paused/, since);
    expect(messagesTo(email).filter((m) => /paused/.test(m.subject))).toHaveLength(1);
  });

  test("parallel wrong passwords from 8 browsers: at most 5 are tried, the rest find it locked", async ({
    page,
    baseURL,
  }) => {
    const email = await signUp(page, "race-guess");
    const since = Date.now();
    const browsers = await onPasswordStep(baseURL as string, email, 8);
    const answers = await Promise.all(
      browsers.map((api) => send(api, "submit", "password", { password: "wrong" })),
    );
    // Each guess is claimed before its check: at most 5 are checked; the rest are told the
    // address is busy, or locked once the 5 have failed.
    const wrong = answers.filter((answer) => /^Wrong password/.test(answer.errors.password ?? ""));
    const lockedNow = answers.filter((answer) => answer.state === "locked");
    const refused = answers.filter((answer) =>
      /^Too many sign-in tries/.test(answer.errors.password ?? ""),
    );
    expect(wrong.length).toBeLessThanOrEqual(4);
    expect(wrong.length + lockedNow.length + refused.length).toBe(8);
    expect(lockedNow.length).toBeGreaterThanOrEqual(1);
    await waitForMail(email, /paused/, since);
    expect(messagesTo(email).filter((m) => /paused/.test(m.subject))).toHaveLength(1);
    await Promise.all(browsers.map((api) => api.dispose()));
  });

  test("parallel code requests from 8 browsers: at most 5 codes are emailed", async ({
    page,
    baseURL,
  }) => {
    const email = await signUp(page, "race-codes");
    const since = Date.now();
    const browsers = await onPasswordStep(baseURL as string, email, 8);
    const answers = await Promise.all(browsers.map((api) => send(api, "useOtp", "password", {})));
    expect(answers.filter((answer) => answer.state === "otp")).toHaveLength(5);
    expect(
      answers.filter((answer) => /^Too many codes/.test(answer.errors.password ?? "")),
    ).toHaveLength(3);
    await expect
      .poll(
        () =>
          messagesTo(email).filter((m) => m.at >= since && /sign-in code/.test(m.subject)).length,
      )
      .toBe(5);
    await page.waitForTimeout(500);
    expect(
      messagesTo(email).filter((m) => m.at >= since && /sign-in code/.test(m.subject)),
    ).toHaveLength(5);
    await Promise.all(browsers.map((api) => api.dispose()));
  });

  test("at most 5 sign-in codes per address in 15 minutes; then a message and no email", async ({
    page,
    browser,
  }) => {
    const email = await signUp(page, "codes-limit");
    const since = Date.now();
    const laptop = await (await browser.newContext()).newPage();
    await laptop.goto("/login");
    for (let sent = 1; sent <= 6; sent++) {
      await laptop.getByTestId("login-email").fill(email);
      await laptop.getByTestId("login-continue").click();
      await expect(laptop.getByTestId("login-step")).toHaveText("Enter your password");
      await laptop.getByTestId("login-password").fill("password123");
      await laptop.getByTestId("login-signin").click();
      if (sent === 6) break;
      await expect(laptop.getByTestId("login-step")).toHaveText("Check your email");
      await laptop.getByTestId("login-back").click();
      await expect(laptop.getByTestId("login-step")).toHaveText("Sign in");
    }
    await expect(laptop.getByTestId("login-error")).toHaveText(
      "Too many codes were sent to this address. Try again in 15 minutes.",
    );
    await expect(laptop.getByTestId("login-step")).toHaveText("Enter your password");
    await expect
      .poll(
        () =>
          messagesTo(email).filter((m) => m.at >= since && /sign-in code/.test(m.subject)).length,
      )
      .toBe(5);
    await laptop.waitForTimeout(500);
    expect(
      messagesTo(email).filter((m) => m.at >= since && /sign-in code/.test(m.subject)),
    ).toHaveLength(5);
    await laptop.context().close();
  });

  test("the code email's link opened on another device shows a code to type here", async ({
    page,
    browser,
  }) => {
    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill("codes@fast.dev");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");
    const mail = await waitForMail("codes@fast.dev", /sign-in code/, since);

    const phone = await (await browser.newContext()).newPage();
    await phone.goto(linkIn(mail));
    const shown =
      (await phone
        .getByText(/^\d{6}$/)
        .first()
        .textContent()) ?? "";
    expect(shown).toMatch(/^\d{6}$/);
    await phone.context().close();

    await page.getByTestId("login-code").fill(shown);
    await page.getByTestId("login-verify").click();
    await expect(page.getByTestId("nav-user")).toHaveText("codes@fast.dev");
  });

  test("new-device email, No: the account is secured and every session signed out", async ({
    page,
    browser,
  }) => {
    const email = fresh("secured");
    await page.goto("/login");
    await page.getByTestId("login-email").fill(email);
    await page.getByTestId("login-continue").click();
    await page.getByTestId("login-password").fill("right-password");
    await page.getByTestId("login-create").click();
    await expect(page.getByTestId("nav-user")).toHaveText(email);

    // A second device: the password, then the code, then the "was this you?" email.
    const since = Date.now();
    const laptop = await (await browser.newContext()).newPage();
    await signIn(laptop, email, "right-password");
    const asked = await waitForMail(email, /New sign-in/, since);

    const phone = await (await browser.newContext()).newPage();
    await phone.goto(linkIn(asked));
    await phone.getByRole("button", { name: /No, secure my account/ }).click();
    await expect(phone.getByText("you told us it was not you")).toBeVisible();

    for (const signedOut of [page, laptop]) {
      await signedOut.goto("/");
      await expect(signedOut.getByTestId("nav-login")).toBeVisible();
    }
    // Locked: the password is no longer offered, only a code from the mailbox.
    const unlock = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill(email);
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");
    const code = await waitForMail(email, /sign-in code/, unlock);
    await page.getByTestId("login-code").fill(codeIn(code));
    await page.getByTestId("login-verify").click();
    await expect(page.getByTestId("nav-user")).toHaveText(email);

    // Unlocked, the password works again, but the device that was not the owner's is
    // forgotten: it needs a code from the mailbox.
    await laptop.goto("/login");
    await laptop.getByTestId("login-email").fill(email);
    await laptop.getByTestId("login-continue").click();
    await laptop.getByTestId("login-password").fill("right-password");
    await laptop.getByTestId("login-signin").click();
    await expect(laptop.getByTestId("login-step")).toHaveText("Check your email");
    await laptop.context().close();
    await phone.context().close();
  });
});

test.describe("Fast Blog - sign in without JavaScript (U5)", () => {
  test.use({ javaScriptEnabled: false });

  test("the steps are plain forms; errors show after the redirect", async ({ page, context }) => {
    const since = Date.now();
    await page.goto("/login");
    await page.getByTestId("login-email").fill("demo@fast.dev");
    await page.getByTestId("login-continue").click();
    await expect(page.getByTestId("login-step")).toHaveText("Enter your password");

    await page.getByTestId("login-password").fill("wrong");
    await page.getByTestId("login-signin").click();
    await expect(page.getByTestId("login-error")).toHaveText("Wrong password, 4 tries left");

    await page.getByTestId("login-password").fill("password123");
    await page.getByTestId("login-signin").click();
    await expect(page.getByTestId("login-step")).toHaveText("Check your email");
    const mail = await waitForMail("demo@fast.dev", /sign-in code/, since);
    await page.getByTestId("login-code").fill(codeIn(mail));
    await page.getByTestId("login-verify").click();

    await expect(page).toHaveURL(/\/$/);
    const cookies = await context.cookies();
    expect(cookies.some((cookie) => cookie.name === "fast_session")).toBe(true);
  });
});
