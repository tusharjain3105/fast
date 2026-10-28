// PRD-144: what tests/e2e/preferences.spec.ts reads and clicks on each render mode's page.
import { preference } from "@fast/core";

export function PreferencesPanel(props: { mode: string }): Node {
  const theme = preference("theme");
  return (
    <section data-testid="prefs-page">
      <h1 data-testid="prefs-mode">{props.mode}</h1>
      <p data-testid="prefs-theme">{theme.value}</p>
      <p data-testid="prefs-applied">{theme.applied}</p>
      <button
        type="button"
        data-testid="prefs-toggle"
        onClick={() => (theme.value = theme.applied === "dark" ? "light" : "dark")}
      >
        Theme
      </button>
    </section>
  );
}
