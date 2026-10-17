import { authStore } from "../../stores/server-auth.store";

export default function ServerAuthLogin() {
  authStore.mode = "login";
  return <p data-testid="auth-page">login page</p>;
}
