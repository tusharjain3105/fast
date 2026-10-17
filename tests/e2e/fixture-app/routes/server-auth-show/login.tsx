import { state } from "@fast/core";

export default function ServerAuthShowLogin() {
  const clicks = state(0);
  return (
    <section>
      <p data-testid="show-page">Login page</p>
      <button type="button" data-testid="show-page-button" onClick={() => clicks.value++}>
        clicked {clicks}
      </button>
    </section>
  );
}
