// PRD-160: no renderMode, nothing read from the request, no data: `fast build` makes it
// static, and it hydrates as a declared static page does.
import { state } from "@fast/core";

// Differs between the two renders, so a page re-rendered in the browser shows it.
const renderedOn = typeof window === "undefined" ? "server" : "browser";

export default function AutoStaticPage() {
  const clicks = state(0);
  return (
    <section data-testid="auto-static-page">
      <p data-testid="auto-rendered-on">{renderedOn}</p>
      <button type="button" data-testid="auto-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}
