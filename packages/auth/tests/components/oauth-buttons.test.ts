import "./_setup";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { _resetActiveAuth } from "../../src/active-auth";
import { OAuthButtons } from "../../src/components/oauth-buttons";
import { createAuth } from "../../src/create-auth";
import { emailPassword, github, google } from "../../src/providers";
import { flush, installFetchMock } from "./_setup";

const SECRET = "oauth-buttons-secret-long-enough-xx";

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  _resetActiveAuth();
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

describe("<OAuthButtons>", () => {
  it("renders one button per configured OAuth provider", () => {
    setupAuth();
    const el = OAuthButtons({ providers: ["google", "github"] }) as HTMLElement;
    expect(el.querySelectorAll("button").length).toBe(2);
    expect(el.querySelector('[data-provider="google"]')).not.toBeNull();
    expect(el.querySelector('[data-provider="github"]')).not.toBeNull();
  });

  it("filters out providers that are not configured", () => {
    setupAuth();
    const el = OAuthButtons({ providers: ["google", "discord"] }) as HTMLElement;
    expect(el.querySelector('[data-provider="discord"]')).toBeNull();
    expect(el.querySelectorAll("button").length).toBe(1);
  });

  it("posts to /auth/sign-in/social and redirects to the returned url", async () => {
    setupAuth();
    const calls = installFetchMock(() => ({ body: { url: "https://provider/oauth" } }));
    let redirectedTo = "";
    const el = OAuthButtons({
      providers: ["google"],
      redirectTo: "/dash",
      redirect: (u) => {
        redirectedTo = u;
      },
    }) as HTMLElement;
    document.body.appendChild(el);
    (el.querySelector('[data-provider="google"]') as HTMLButtonElement).click();
    await flush();
    expect(calls[0].url).toBe("/auth/sign-in/social");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ provider: "google", callbackURL: "/dash" });
    expect(redirectedTo).toBe("https://provider/oauth");
  });
});
