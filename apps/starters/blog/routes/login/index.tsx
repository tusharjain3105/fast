import { state } from "@fast/core";

import { Button } from "../_ui/button";
import { Input } from "../_ui/input";

export const title = "Sign in";

export default function Login() {
  const email = state("");
  const password = state("");
  const error = state("");
  const busy = state(false);

  async function submit(path: "login" | "signup"): Promise<void> {
    error.value = "";
    busy.value = true;
    const res = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.value, password: password.value }),
    });
    busy.value = false;
    if (!res.ok) {
      // A 422 from the route's schema lists one issue per bad field.
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        issues?: { message: string }[];
      };
      error.value =
        data.error ??
        data.issues?.map((issue) => issue.message).join(" ") ??
        "Something went wrong.";
      return;
    }
    window.location.href = "/";
  }

  return (
    <div className="mx-auto max-w-sm space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Sign in</h1>
      <Input
        type="email"
        value={email.value}
        placeholder="you@example.com"
        onInput={(e: Event) => (email.value = (e.target as HTMLInputElement).value)}
      />
      <Input
        type="password"
        value={password.value}
        placeholder="Password (6+ chars)"
        onInput={(e: Event) => (password.value = (e.target as HTMLInputElement).value)}
      />
      <p className="text-sm text-red-500" data-testid="auth-error">
        {error.value}
      </p>
      <div className="flex gap-3">
        <Button onClick={() => void submit("login")} data-testid="login-btn">
          Sign in
        </Button>
        <Button variant="outline" onClick={() => void submit("signup")} data-testid="signup-btn">
          Create account
        </Button>
      </div>
    </div>
  );
}
