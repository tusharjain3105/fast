// PRD-77 task 5: the CSP sweep's five render modes, each linked to the others, so a client
// navigation between any two of them runs under the enforced policy.
import type { LayoutProps } from "@fast/core";

const MODES = ["ssr", "client", "static", "isr", "ppr"];

export default function SweepLayout({ children }: LayoutProps) {
  return (
    <div data-testid="sweep">
      <nav>
        {MODES.map((mode) => (
          <a href={`/csp/sweep/${mode}`} data-testid={`sweep-to-${mode}`}>
            {mode}
          </a>
        ))}
      </nav>
      {children}
    </div>
  );
}
