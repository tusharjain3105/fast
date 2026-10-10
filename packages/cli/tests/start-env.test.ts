import { describe, expect, it } from "bun:test";

import { defaultStartEnv } from "../src/start-env";

describe("defaultStartEnv() — fast start runs in production", () => {
  it("sets NODE_ENV to production when unset", () => {
    const env: Record<string, string | undefined> = {};
    defaultStartEnv(env);
    expect(env.NODE_ENV).toBe("production");
  });

  it("keeps an explicit NODE_ENV", () => {
    const env: Record<string, string | undefined> = { NODE_ENV: "staging" };
    defaultStartEnv(env);
    expect(env.NODE_ENV).toBe("staging");
  });
});
