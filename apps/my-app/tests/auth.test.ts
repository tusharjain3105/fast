import { describe, it } from "bun:test";

import authService from "../services/auth.service";

const DUMMY_EMAIL = "example@gmail.com";

describe("Auth flow", () => {
  it("should query user database", async () => {
    await authService.doesUserExist(DUMMY_EMAIL);
  });
});
