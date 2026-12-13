import "./_setup";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { _resetActiveAuth } from "../../src/active-auth";
import { MagicLinkForm, OTPForm } from "../../src/components/passwordless-forms";
import { createAuth } from "../../src/create-auth";
import { emailPassword } from "../../src/providers";
import { flush, installFetchMock, typeInto } from "./_setup";

const SECRET = "passwordless-forms-secret-long-xx";

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  _resetActiveAuth();
  document.body.innerHTML = "";
});

function setupAuth(basePath = "/auth") {
  return createAuth({
    basePath,
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
  });
}

const submit = (el: HTMLElement) =>
  (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();

describe("<MagicLinkForm>", () => {
  it.each([
    ["/auth", "/auth"],
    ["/api/auth", "/api/auth"],
    ["/api/auth/", "/api/auth"],
    ["/", ""],
  ])("posts to %s and shows a confirmation state", async (basePath, prefix) => {
    setupAuth(basePath);
    const calls = installFetchMock(() => ({ body: { status: true } }));
    const el = MagicLinkForm({ redirectTo: "/dash" }) as HTMLElement;
    document.body.appendChild(el);
    typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, "a@b.com");
    submit(el);
    await flush();
    expect(calls[0].url).toBe(prefix + "/sign-in/magic-link");
    expect(calls[0].body).toEqual({ email: "a@b.com", callbackURL: "/dash" });
    expect(el.textContent?.toLowerCase()).toContain("check your email");
  });
});

describe("<OTPForm>", () => {
  it("step 1 posts send-verification-otp and advances to the code step", async () => {
    setupAuth();
    const calls = installFetchMock(() => ({ body: { success: true } }));
    const el = OTPForm({ redirectTo: "/dash" }) as HTMLElement;
    document.body.appendChild(el);
    typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, "a@b.com");
    submit(el);
    await flush();
    expect(calls[0].url).toBe("/auth/email-otp/send-verification-otp");
    expect(calls[0].body).toEqual({ email: "a@b.com", type: "sign-in" });
    expect(el.querySelector('input[name="otp"]')).not.toBeNull();
  });

  it.each([
    ["/auth", "/auth"],
    ["/api/auth", "/api/auth"],
    ["/api/auth/", "/api/auth"],
    ["/", ""],
  ])("verifies the code at %s and updates auth state", async (basePath, prefix) => {
    const auth = setupAuth(basePath);
    const calls = installFetchMock((c) =>
      c.url.includes("sign-in/email-otp")
        ? { body: { user: { id: "u1", email: "a@b.com", name: "A" }, session: { id: "s1" } } }
        : { body: { success: true } },
    );
    const el = OTPForm({ redirectTo: "/dash" }) as HTMLElement;
    document.body.appendChild(el);
    typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, "a@b.com");
    submit(el);
    await flush();
    typeInto(el.querySelector('input[name="otp"]') as HTMLInputElement, "123456");
    submit(el);
    await flush();
    const verify = calls.find((c) => c.url.includes("sign-in/email-otp"));
    expect(calls[0].url).toBe(prefix + "/email-otp/send-verification-otp");
    expect(verify?.url).toBe(prefix + "/sign-in/email-otp");
    expect(verify?.body).toEqual({ email: "a@b.com", otp: "123456" });
    expect(auth.user.value?.email).toBe("a@b.com");
  });

  it("locks after 3 failed verify attempts", async () => {
    setupAuth();
    installFetchMock((c) =>
      c.url.includes("sign-in/email-otp")
        ? { status: 401, body: { message: "Invalid code" } }
        : { body: { success: true } },
    );
    const el = OTPForm({}) as HTMLElement;
    document.body.appendChild(el);
    typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, "a@b.com");
    submit(el);
    await flush();
    for (let i = 0; i < 3; i++) {
      typeInto(el.querySelector('input[name="otp"]') as HTMLInputElement, "000000");
      submit(el);
      await flush();
    }
    expect(el.textContent?.toLowerCase()).toContain("too many attempts");
  });
});
