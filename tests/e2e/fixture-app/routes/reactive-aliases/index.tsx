// PRD-124: consts taken from a store or a state() stay reactive; snapshot() and a let stay
// the value from the first render.
import { snapshot, state, store } from "@fast/core";

import { authStore } from "../../stores/alias.store";

export default function ReactiveAliasesPage() {
  const ui = store({ count: 0 });
  const box = state({ n: 1 });
  const reported = state("");

  const link = authStore.preset.link;
  const { label } = authStore.preset;
  const count = ui.count;
  const n = box.value.n;
  const frozen = snapshot(() => authStore.preset.link);
  let first = authStore.preset.label;

  return (
    <section data-testid="aliases-page">
      <button
        data-testid="swap"
        onClick={() => (authStore.preset = { link: "/signup", label: "Sign up" })}
      >
        swap
      </button>
      <button data-testid="inc" onClick={() => ui.count++}>
        inc
      </button>
      <button data-testid="bump" onClick={() => (box.value = { n: n + 1 })}>
        bump
      </button>
      <button data-testid="report" onClick={() => (reported.value = `${link} ${label}`)}>
        report
      </button>

      <a data-testid="link" href={link}>
        {label}
      </a>
      <p data-testid="count">{count}</p>
      <p data-testid="n">{n}</p>
      <p data-testid="frozen">{frozen}</p>
      <p data-testid="first">{first}</p>
      <p data-testid="reported">{reported}</p>
    </section>
  );
}
