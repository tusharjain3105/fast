import { compute, error, type LoaderArgs, type PageProps, Show, state } from "@fast/core";

import { DISPUTE_CATEGORIES } from "../../../../configs/disputes.config";
import {
  type DisputeThread,
  disputeForStaff,
  disputeThread,
  staffWrite,
} from "../../../../server/disputes.server";
import { Card, inputClass, Label } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";
import { disputeChat } from "../../../../ui/rail/dispute-chat";
import { DisputeStatus } from "../../../../ui/rail/dispute-status";
import { ChatLine, Composer, MessageList, withMessage } from "../../../../ui/rail/dispute-thread";

export function loader({ params }: LoaderArgs<"/admin/disputes/[id]">): DisputeThread {
  const thread = disputeForStaff(params.id);
  if (thread === null) throw error(404, "No such dispute");
  return thread;
}

export function title(): string {
  return "Dispute";
}

const OPEN = new Set(["opened", "awaiting_operator", "awaiting_passenger", "escalated"]);

export default function AdminDispute({ data }: PageProps<typeof loader>): Node {
  const thread = state<DisputeThread>(data);
  const chat = disputeChat(
    data.id,
    "staff",
    (message, status) => (thread.value = withMessage(thread.value, message, status)),
    async () => (thread.value = await disputeThread(data.id)),
  );
  const open = compute(() => OPEN.has(thread.value.status));
  const outcome = state("");
  const deciding = state(false);
  const problem = state("");

  async function write(
    action: "reply" | "resolve" | "reject",
    text: string,
  ): Promise<string | null> {
    const result = await staffWrite({ id: data.id, text, action });
    thread.value = await disputeThread(data.id);
    return result.error;
  }

  async function decide(action: "resolve" | "reject"): Promise<void> {
    if (outcome.value.trim() === "" || deciding.value) return;
    deciding.value = true;
    try {
      problem.value = (await write(action, outcome.value)) ?? "";
      if (problem.value === "") outcome.value = "";
    } finally {
      deciding.value = false;
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem] lg:items-start">
      <section className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-display text-3xl font-bold">
            {DISPUTE_CATEGORIES[data.category as keyof typeof DISPUTE_CATEGORIES]}
          </h1>
          <DisputeStatus status={compute(() => thread.value.status)} viewer="staff" />
        </div>
        <Card className="grid gap-4 p-4">
          <MessageList messages={compute(() => thread.value.messages)} me="staff" />
          <ChatLine live={chat.live} otherTyping={chat.otherTyping} other="The passenger" />
          <Show when={open}>
            <Composer
              placeholder="Reply to the passenger"
              action="Send"
              send={(text) => write("reply", text)}
              typed={chat.typed}
            />
          </Show>
        </Card>
      </section>
      <aside className="grid gap-3">
        <Card className="grid gap-2 p-4 text-sm">
          <span className="text-muted">PNR</span>
          <span className="font-mono">{data.pnr}</span>
          <span className="text-muted">Zone</span>
          <span>{data.zone ?? "none"}</span>
        </Card>
        <Show when={open}>
          <Card className="grid gap-2 p-4">
            <Label for="outcome">Outcome</Label>
            <textarea id="outcome" rows={3} className={inputClass} bind:value={outcome} />
            <p className="text-sm text-wl" role="alert">
              {problem}
            </p>
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={compute(() => deciding.value || outcome.value.trim() === "")}
                onClick={() => void decide("resolve")}
              >
                Resolve
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={compute(() => deciding.value || outcome.value.trim() === "")}
                onClick={() => void decide("reject")}
              >
                Reject
              </Button>
            </div>
            <p className="text-xs text-muted">
              The outcome is sent to the passenger, who can reopen within 7 days.
            </p>
          </Card>
        </Show>
      </aside>
    </div>
  );
}
