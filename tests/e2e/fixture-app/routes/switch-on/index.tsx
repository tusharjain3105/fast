import { Match, state, Switch } from "@fast/core";

// PRD-136: <Switch on> and <Match is> on a state value, with an array case and a
// default written first (it still renders last).
export default function SwitchOnPage() {
  const status = state("loading");

  return (
    <section data-testid="so-page">
      <button type="button" data-testid="to-error" onClick={() => (status.value = "error")}>
        error
      </button>
      <button type="button" data-testid="to-timeout" onClick={() => (status.value = "timeout")}>
        timeout
      </button>
      <button type="button" data-testid="to-other" onClick={() => (status.value = "other")}>
        other
      </button>
      <button type="button" data-testid="to-loading" onClick={() => (status.value = "loading")}>
        loading
      </button>
      <Switch on={status}>
        <Match default>
          <p data-testid="so-default">Default</p>
        </Match>
        <Match is="loading">
          <p data-testid="so-loading">Loading</p>
        </Match>
        <Match is={["error", "timeout"]}>
          <p data-testid="so-error">Error or timeout</p>
        </Match>
      </Switch>
      <Switch on={status.value}>
        <Match is="loading">
          <p data-testid="so2-loading">Loading</p>
        </Match>
        <Match default>
          <p data-testid="so2-other">Not loading</p>
        </Match>
      </Switch>
    </section>
  );
}
