import { authStore } from "../../stores/server-auth.store";

export default function ServerAuthSignup() {
  authStore.mode = "signup";
  return <p data-testid="auth-page">signup page</p>;
}
