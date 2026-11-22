import { authStore } from "../../stores/server-auth.store";

// Rendered per request: server-state.spec.ts counts the layout module's runs (PRD-160).
export const renderMode = "ssr";

export default function ServerAuthLogin() {
  authStore.mode = "login";
  return <p data-testid="auth-page">login page</p>;
}
