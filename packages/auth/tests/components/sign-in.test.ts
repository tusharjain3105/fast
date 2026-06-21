import "./_setup";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { _resetActiveAuth } from "../../src/active-auth";
import { SignIn } from "../../src/components/sign-in";
import { createAuth } from "../../src/create-auth";
import { emailPassword, github, google } from "../../src/providers";
import { flush, installFetchMock, typeInto } from "./_setup";

const SECRET = "sign-in-component-secret-long-enough";

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  _resetActiveAuth();
  document.body.innerHTML = "";
});

function setupAuth() {
  return createAuth({
    providers: [
      emailPassword(),
      google({ clientId: "g", clientSecret: "gs" }),
      github({ clientId: "h", clientSecret: "hs" }),
    ],
    session: { adapter: "cookie", secret: SECRET },
  });
}

describe("<SignIn>", () => {
  it("renders email fields and only the requested configured providers", () => {
    setupAuth();
    const el = SignIn({ providers: ["email", "google"] }) as HTMLElement;
    expect(el.querySelector('input[type="email"]')).not.toBeNull();
    expect(el.querySelector('input[type="password"]')).not.toBeNull();
    expect(el.querySelector('[data-provider="google"]')).not.toBeNull();
    expect(el.querySelector('[data-provider="github"]')).toBeNull();
  });

  it("submits to /auth/sign-in/email and updates auth state on success", async () => {
    const auth = setupAuth();
    const calls = installFetchMock(() => ({
      body: { user: { id: "u1", email: "a@b.com", name: "A" }, session: { id: "s1" } },
    }));
    const el = SignIn({ providers: ["email"], redirectTo: "/dash" }) as HTMLElement;
    document.body.appendChild(el);
    typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, "a@b.com");
    typeInto(el.querySelector('input[type="password"]') as HTMLInputElement, "Password123!");
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(calls[0].url).toBe("/auth/sign-in/email");
    expect(calls[0].body).toEqual({ email: "a@b.com", password: "Password123!" });
    expect(auth.user.value?.email).toBe("a@b.com");
  });

  it("displays an inline error when sign-in fails", async () => {
    setupAuth();
    installFetchMock(() => ({ status: 401, body: { message: "Invalid credentials" } }));
    const el = SignIn({ providers: ["email"] }) as HTMLElement;
    document.body.appendChild(el);
    typeInto(el.querySelector('input[type="email"]') as HTMLInputElement, "a@b.com");
    typeInto(el.querySelector('input[type="password"]') as HTMLInputElement, "wrong");
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await flush();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Invalid credentials");
  });
});
