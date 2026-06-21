import { afterEach, describe, expect, it } from "bun:test";

import { _resetActiveAuth, getActiveAuth } from "../src/active-auth";
import { createAuth } from "../src/create-auth";
import { emailPassword, github, google, magicLink, otp } from "../src/providers";

const SECRET = "active-auth-test-secret-long-enough";

function make() {
  return createAuth({
    providers: [
      emailPassword(),
      google({ clientId: "g", clientSecret: "gs" }),
      github({ clientId: "h", clientSecret: "hs" }),
      magicLink({ sendMagicLink: async () => {} }),
      otp({ sendOTP: async () => {} }),
    ],
    session: { adapter: "cookie", secret: SECRET },
  });
}

afterEach(() => _resetActiveAuth());

// ---------------------------------------------------------------------------
// Task 0: active-auth registry + provider exposure
// ---------------------------------------------------------------------------
describe("active auth registry", () => {
  it("exposes the configured provider ids via auth.providers", () => {
    const auth = make();
    expect(auth.providers).toContain("email");
    expect(auth.providers).toContain("google");
    expect(auth.providers).toContain("github");
    expect(auth.providers).toContain("magicLink");
    expect(auth.providers).toContain("otp");
  });

  it("getActiveAuth() returns the most recently created instance", () => {
    const auth = make();
    expect(getActiveAuth()).toBe(auth);
  });

  it("getActiveAuth() throws when no instance has been created", () => {
    _resetActiveAuth();
    expect(() => getActiveAuth()).toThrow();
  });
});
