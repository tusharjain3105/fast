import { compute, state, store } from "@fast/core";

// Home page — exercises state(), compute(), store(), and event handlers so the
// E2E specs can verify event survival and fine-grained reactivity post-hydration.
export default function Home() {
  const count = state(0);
  const doubled = compute(() => count.value * 2);
  const echo = state("");
  const user = store({ name: "Ada" });

  return (
    <section style={{ padding: "1rem" }}>
      <h1 data-testid="heading">Fast E2E Fixture</h1>

      {/* state + compute + event survival */}
      <button type="button" data-testid="increment" onClick={() => count.value++}>
        increment
      </button>
      <p>
        count: <span data-testid="count">{count}</span>
      </p>
      <p>
        doubled: <span data-testid="doubled">{doubled}</span>
      </p>

      {/* input → state (onInput) */}
      <input data-testid="echo-input" onInput={(e) => (echo.value = (e.target as HTMLInputElement).value)} />
      <p>
        echo: <span data-testid="echo">{echo}</span>
      </p>

      {/* store property mutation — only the name node should update */}
      <button type="button" data-testid="rename" onClick={() => (user.name = "Grace")}>
        rename
      </button>
      <p>
        user: <span data-testid="username">{user.name}</span>
      </p>
    </section>
  );
}
