// PRD-110: the innermost layout, inside nested/_layout.tsx.
import { state } from "@fast/core";

const renderedOn = typeof window === "undefined" ? "server" : "browser";

export default function DeepLayout({ children }: { children?: Node }) {
  const clicks = state(0);
  return (
    <div data-testid="deep-layout">
      <p data-testid="deep-rendered-on">{renderedOn}</p>
      <button type="button" data-testid="deep-layout-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      {children}
    </div>
  );
}
