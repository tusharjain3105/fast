// One file, one URL: a browser visit renders the page, and the form posts back
// to the same URL, where POST sets the cookie routes/admin/_middleware.ts checks.
export function POST(): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: "/admin", "Set-Cookie": "user=demo; Path=/; HttpOnly; SameSite=Lax" },
  });
}

export const title = "Sign in";

export default function Login() {
  return (
    <main style={{ maxWidth: "32rem", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1 style={{ color: "#38bdf8" }}>Log in</h1>
      <p style={{ color: "#94a3b8" }}>
        /admin is guarded by middleware. This demo login sets a cookie.
      </p>
      <form method="post" action="/login">
        <button type="submit" style={{ padding: "0.5rem 1rem", borderRadius: "0.5rem" }}>
          Log in as demo
        </button>
      </form>
    </main>
  );
}
