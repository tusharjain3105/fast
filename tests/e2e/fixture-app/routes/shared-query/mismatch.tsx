import { compute, query } from "@fast/core";

// PRD-139: one key, two different getters at two call sites. `fast dev` warns,
// naming both; only the first getter runs.
function First(): Node {
  const q = query(async () => "first", { key: "shared-mismatch" });
  return (<p data-testid="mismatch-first">{compute(() => q.data.value ?? "loading")}</p>) as Node;
}

function Second(): Node {
  const q = query(async () => "second", { key: "shared-mismatch" });
  return (<p data-testid="mismatch-second">{compute(() => q.data.value ?? "loading")}</p>) as Node;
}

export default function SharedQueryMismatch(): Node {
  return (
    <section>
      <First />
      <Second />
    </section>
  ) as Node;
}
