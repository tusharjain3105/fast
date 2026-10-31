import { compute } from "@fast/core";

import { cx } from "../cx";
import { read } from "../read";

const LABELS: Record<string, { label: string; tone: string }> = {
  opened: { label: "Opened", tone: "bg-sunken text-muted" },
  awaiting_operator: { label: "With the operator", tone: "bg-rac/15 text-rac" },
  awaiting_passenger: { label: "Waiting for you", tone: "bg-action/15 text-action" },
  escalated: { label: "Escalated", tone: "bg-wl/15 text-wl" },
  resolved: { label: "Resolved", tone: "bg-cnf/15 text-cnf" },
  rejected: { label: "Rejected", tone: "bg-regret/15 text-regret" },
  closed: { label: "Closed", tone: "bg-sunken text-muted" },
};

export function disputeStatusLabel(status: string): string {
  return LABELS[status]?.label ?? status;
}

export function DisputeStatus(props: { status: string | { readonly value: string } }): Node {
  // Read inside a compute: the thread page passes a status that changes as the dispute moves.
  const entry = compute(
    () => LABELS[read(props.status)] ?? { label: read(props.status), tone: "bg-sunken" },
  );
  return (
    <span
      data-testid="dispute-status"
      className={compute(() =>
        cx("rounded-full px-2.5 py-0.5 text-xs font-semibold", entry.value.tone),
      )}
    >
      {compute(() => entry.value.label)}
    </span>
  ) as Node;
}
