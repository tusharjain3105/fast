import { compute, For, type PageProps, Show, state } from "@fast/core";

import { requireAdmin } from "../../../../server/admin/access.server";
import {
  decideRefund,
  type PendingRefund,
  pendingRefunds,
} from "../../../../server/admin/manage.server";
import { formatInstant, formatRupees } from "../../../../ui/format";
import { Card, inputClass } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";

export const title = "Refund approvals";

export function loader(): { refunds: PendingRefund[] } {
  requireAdmin();
  return { refunds: pendingRefunds() };
}

const LABEL: Record<string, string> = {
  needs_approval: "Waiting",
  paid: "Paid",
  rejected: "Rejected",
};

function RefundRow({ refund }: { refund: PendingRefund }): Node {
  const status = state(refund.status);
  const busy = state(false);
  const reason = state("");
  const problem = state("");
  async function decide(decision: "approve" | "reject"): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    try {
      const result = await decideRefund({
        id: refund.id,
        decision,
        reason: decision === "reject" ? reason.value : undefined,
      });
      status.value = result.status;
      problem.value = "";
    } catch (cause) {
      problem.value = cause instanceof Error ? cause.message : "Not saved.";
    } finally {
      busy.value = false;
    }
  }
  const waiting = compute(() => status.value === "needs_approval");
  return (
    <Card className="grid gap-3 p-4" data-testid="pending-refund">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-display text-2xl font-bold tabular">
          {formatRupees(refund.amount)}
        </span>
        <span className="font-semibold">{compute(() => LABEL[status.value] ?? status.value)}</span>
      </div>
      <p className="text-sm text-muted">
        PNR <span className="font-mono">{refund.pnr}</span> · train{" "}
        <span className="font-mono">{refund.train}</span> {refund.zone} · {refund.reason} ·{" "}
        {formatInstant(refund.createdAt)}
      </p>
      <Show when={waiting}>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-center">
          <input
            aria-label="Reason to reject"
            placeholder="Reason, if rejecting"
            className={inputClass}
            bind:value={reason}
          />
          <Button size="sm" disabled={busy} onClick={() => void decide("approve")}>
            Approve
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={compute(() => busy.value || reason.value.trim().length < 3)}
            onClick={() => void decide("reject")}
          >
            Reject
          </Button>
        </div>
      </Show>
      <p className="text-sm text-wl" role="alert">
        {problem}
      </p>
    </Card>
  ) as Node;
}

export default function Refunds({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Refund approvals</h1>
      <p className="text-muted">
        Refunds above ₹5,000 wait here. Approving pays the refund to the original payment.
      </p>
      {data.refunds.length === 0 ? <p className="text-muted">Nothing waiting.</p> : null}
      <For each={data.refunds}>
        {(refund: PendingRefund) => <RefundRow key={refund.id} refund={refund} />}
      </For>
    </div>
  );
}
