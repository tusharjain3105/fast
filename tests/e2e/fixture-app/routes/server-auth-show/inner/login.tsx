import { state } from "@fast/core";

export default function ServerAuthShowInnerLogin() {
  const clicks = state(0);
  return (
    <section>
      <p data-testid="show-inner-page">Inner login page</p>
      <button type="button" data-testid="show-inner-button" onClick={() => clicks.value++}>
        clicked {clicks}
      </button>
    </section>
  );
}
