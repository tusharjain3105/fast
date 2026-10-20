// PRD-134: a layout and its pages may return what any JSX child may be. This layout
// returns an array; its pages return a string, a number, nothing and an array.
import { state, type LayoutProps } from "@fast/core";

const LINKS = ["text", "count", "empty", "list", "server", "frozen"];

export default function ReturnsLayout({ children }: LayoutProps) {
  const clicks = state(0);
  return [
    <nav style={{ display: "flex", gap: "1rem" }}>
      {LINKS.map((name) => (
        <a href={`/returns/${name}`} data-testid={`returns-${name}`}>
          {name}
        </a>
      ))}
    </nav>,
    <button type="button" data-testid="returns-counter" onClick={() => clicks.value++}>
      {clicks.value}
    </button>,
    <main data-testid="returns-main">{children}</main>,
  ];
}
