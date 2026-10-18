// Only reachable through routes/admin/_middleware.ts. The session it sets is for
// server code (route handlers, rpc functions): a page hydrates in the browser,
// where server state does not exist, so it should not render from it.
export const title = "Admin";

export default function Admin() {
  return (
    <main style={{ maxWidth: "32rem", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1 style={{ color: "#38bdf8" }}>Admin</h1>
      <p>Only a logged-in caller gets this far.</p>
      <form method="post" action="/logout">
        <button type="submit" style={{ padding: "0.5rem 1rem", borderRadius: "0.5rem" }}>
          Log out
        </button>
      </form>
    </main>
  );
}
