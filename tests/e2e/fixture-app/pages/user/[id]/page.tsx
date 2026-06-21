import { query, url } from "@fast/core";

// In-memory "database" — the query getter resolves against it asynchronously so
// the reactive spec can assert query() re-fetches when the :id URL param changes.
const USERS: Record<string, string> = {
  "1": "Alice",
  "2": "Bob",
  "3": "Carol",
};

export default function UserPage() {
  // Reading url.params.id inside the getter registers it as a dependency, so a
  // navigation that changes :id re-runs the query.
  const user = query(async () => {
    const id = url.params.id;
    return { id, name: USERS[id] ?? "unknown" };
  });

  return (
    <section style={{ padding: "1rem" }}>
      <h1 data-testid="user-heading">User Detail</h1>
      <p>
        name: <span data-testid="user-name">{user.data.value?.name ?? "…"}</span>
      </p>
      <nav style={{ display: "flex", gap: "0.5rem" }}>
        <a href="/user/1" data-testid="to-user-1">
          User 1
        </a>
        <a href="/user/3" data-testid="to-user-3">
          User 3
        </a>
        <a href="/" data-testid="to-home">
          Home
        </a>
      </nav>
    </section>
  );
}
