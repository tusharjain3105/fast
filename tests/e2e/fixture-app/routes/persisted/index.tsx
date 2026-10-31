// PRD-140: an ssr page over persisted state; tests/e2e/persisted-state.spec.ts.
import { draft, theme, visits } from "../../stores/persisted.store";

export const renderMode = "ssr";

export default function PersistedPage(): Node {
  return (
    <section data-testid="persisted-page" data-theme={theme.value}>
      <p data-testid="pt-visits">{visits.value}</p>
      {visits.value > 0 ? <p data-testid="pt-visited">visited</p> : null}
      <button type="button" data-testid="pt-visit" onClick={() => visits.value++}>
        Visit
      </button>
      <p data-testid="pt-theme">{theme.value}</p>
      <button
        type="button"
        data-testid="pt-toggle"
        onClick={() => (theme.value = theme.value === "dark" ? "light" : "dark")}
      >
        Theme
      </button>
      <input data-testid="pt-title" bind:value={draft.title} />
      <p data-testid="pt-title-out">{draft.title}</p>
    </section>
  );
}
