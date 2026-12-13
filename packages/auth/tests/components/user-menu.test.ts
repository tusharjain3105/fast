import "./_setup";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR, h } from "@fast/core";

import { _resetActiveAuth } from "../../src/active-auth";
import { SignOutButton, UserAvatar, UserMenu, UserName } from "../../src/components/user-menu";
import { createAuth } from "../../src/create-auth";
import { emailPassword } from "../../src/providers";
import { flush, installFetchMock } from "./_setup";

const SECRET = "user-menu-component-secret-long-x";

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  _resetActiveAuth();
  document.body.innerHTML = "";
});

function setupAuth(basePath?: string) {
  return createAuth({
    basePath,
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
  });
}

// oxlint-disable-next-line typescript/no-explicit-any -- test user fixtures
function signIn(auth: any, over: Record<string, unknown> = {}): void {
  auth.user.value = {
    id: "u1",
    email: "ada@example.com",
    emailVerified: true,
    name: "Ada Lovelace",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

function host(node: Node): HTMLElement {
  const div = document.createElement("div");
  document.body.appendChild(div);
  div.appendChild(node);
  return div;
}

describe("<UserMenu>", () => {
  it("hides children when signed out and reveals them when signed in", () => {
    const auth = setupAuth();
    const h1 = host(UserMenu({ auth, children: h("span", null, "Account") }));
    expect(h1.textContent).not.toContain("Account");
    signIn(auth);
    expect(h1.textContent).toContain("Account");
  });
});

describe("<UserAvatar>", () => {
  it("renders an <img> from user.image", () => {
    const auth = setupAuth();
    signIn(auth, { image: "https://img/x.png" });
    const h1 = host(UserAvatar({ auth }));
    expect(h1.querySelector("img")?.getAttribute("src")).toBe("https://img/x.png");
  });

  it("renders initials when there is no image", () => {
    const auth = setupAuth();
    signIn(auth);
    const h1 = host(UserAvatar({ auth }));
    expect(h1.textContent).toContain("AL");
  });
});

describe("<UserName>", () => {
  it("renders the user's name", () => {
    const auth = setupAuth();
    signIn(auth);
    const h1 = host(UserName({ auth }));
    expect(h1.textContent).toContain("Ada Lovelace");
  });
});

describe("<SignOutButton>", () => {
  it.each([
    [undefined, "/auth/sign-out"],
    ["/", "/sign-out"],
    ["/api/auth/", "/api/auth/sign-out"],
  ])("posts with base path %s and clears auth state", async (basePath, url) => {
    const auth = setupAuth(basePath);
    signIn(auth);
    auth.session.value = { id: "s1", userId: "u1", expiresAt: new Date(), createdAt: new Date() };
    const calls = installFetchMock(() => ({ body: {} }));
    const el = SignOutButton({ auth, redirectTo: "/login" }) as HTMLElement;
    document.body.appendChild(el);
    el.click();
    await flush();
    expect(calls[0].url).toBe(url);
    expect(auth.user.value).toBeNull();
    expect(auth.session.value).toBeNull();
  });
});
