import "./_setup";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { _resetActiveAuth } from "../../src/active-auth";
import { SignUp } from "../../src/components/sign-up";
import { createAuth } from "../../src/create-auth";
import { emailPassword } from "../../src/providers";
import { flush, installFetchMock, typeInto } from "./_setup";

const SECRET = "sign-up-component-secret-long-enough";

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  _resetActiveAuth();
  document.body.innerHTML = "";
});

function setupAuth() {
  return createAuth({
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
  });
}

function fill(el: HTMLElement, email: string, pw: string, confirm: string): void {
  typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, email);
  typeInto(el.querySelector('input[name="password"]') as HTMLInputElement, pw);
  typeInto(el.querySelector('input[name="confirmPassword"]') as HTMLInputElement, confirm);
}

describe("<SignUp>", () => {
  it("shows an error and does not call the API on password mismatch", async () => {
    setupAuth();
    const calls = installFetchMock(() => ({ body: {} }));
    const el = SignUp({ providers: ["email"] }) as HTMLElement;
    document.body.appendChild(el);
    fill(el, "a@b.com", "Password123!", "Different1!");
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(calls.length).toBe(0);
    expect(el.querySelector('[role="alert"]')?.textContent?.toLowerCase()).toContain("match");
  });

  it("submits to /auth/sign-up/email and navigates when verification is off", async () => {
    const auth = setupAuth();
    const calls = installFetchMock(() => ({
      body: { user: { id: "u1", email: "a@b.com", name: "A" }, session: { id: "s1" } },
    }));
    const el = SignUp({ providers: ["email"], redirectTo: "/welcome" }) as HTMLElement;
    document.body.appendChild(el);
    fill(el, "a@b.com", "Password123!", "Password123!");
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(calls[0].url).toBe("/auth/sign-up/email");
    expect(calls[0].body.email).toBe("a@b.com");
    expect(calls[0].body.password).toBe("Password123!");
    expect(auth.user.value?.email).toBe("a@b.com");
  });

  it("shows a 'check your email' state when verification is required", async () => {
    const auth = setupAuth();
    installFetchMock(() => ({ body: { user: { id: "u1", email: "a@b.com", name: "A" } } }));
    const el = SignUp({ providers: ["email"], requireEmailVerification: true }) as HTMLElement;
    document.body.appendChild(el);
    fill(el, "a@b.com", "Password123!", "Password123!");
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(el.textContent?.toLowerCase()).toContain("check your email");
    expect(auth.user.value).toBeNull();
  });

  it("displays an inline API error", async () => {
    setupAuth();
    installFetchMock(() => ({ status: 422, body: { message: "Email already in use" } }));
    const el = SignUp({ providers: ["email"] }) as HTMLElement;
    document.body.appendChild(el);
    fill(el, "a@b.com", "Password123!", "Password123!");
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Email already in use");
  });
});
