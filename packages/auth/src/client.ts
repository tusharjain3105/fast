import { createAuthState } from "./auth-state";

export { SignIn } from "./components/sign-in";
export { SignUp } from "./components/sign-up";

/** Browser-safe state for the email forms. No database or secret is needed. */
export function createAuthClient() {
  return { ...createAuthState(), providers: ["email"], basePath: "/api/auth" };
}
