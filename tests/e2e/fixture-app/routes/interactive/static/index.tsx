// PRD-103: a static page boots the client and hydrates, keeping its server HTML.
import { state } from "@fast/core";

export const renderMode = "static";

// Differs between the two renders, so a page re-rendered in the browser shows it.
const renderedOn = typeof window === "undefined" ? "server" : "browser";

export default function InteractiveStaticPage() {
  const clicks = state(0);
  const text = state("hello");
  return (
    <section data-testid="interactive-page">
      <p data-testid="rendered-on">{renderedOn}</p>
      <button type="button" data-testid="interactive-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      <input data-testid="interactive-input" bind:value={text} />
      <p data-testid="interactive-echo">{text.value}</p>
      <div data-testid="interactive-menu" onClickOutside={(_event, el) => (el.hidden = true)}>
        menu
      </div>
    </section>
  );
}
