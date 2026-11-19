import {
  compute,
  defineSocket,
  error,
  type LoaderArgs,
  type PageProps,
  Show,
  state,
} from "@fast/core";

import { DISPUTE_CATEGORIES } from "../../../../configs/disputes.config";
import { currentUser } from "../../../../server/auth/session.server";
import { ChatIn, chatMember, ChatOut, chatTopic } from "../../../../server/dispute-chat.server";
import {
  disputeForUser,
  type DisputeThread,
  disputeThread,
  passengerWrite,
} from "../../../../server/disputes.server";
import { Card } from "../../../../ui/primitives";
import { disputeChat } from "../../../../ui/rail/dispute-chat";
import { DisputeStatus } from "../../../../ui/rail/dispute-status";
import { ChatLine, Composer, MessageList, withMessage } from "../../../../ui/rail/dispute-thread";

export function loader({ params }: LoaderArgs<"/disputes/[id]">): DisputeThread {
  const user = currentUser();
  const thread = user === null ? null : disputeForUser(params.id, user.id);
  if (thread === null) throw error(404, "No such dispute");
  return thread;
}

// The chat of one dispute: its passenger and the console both join it (the console page dials
// this path too). Messages are written through the write rpcs, which store them and announce
// them here; the socket itself carries only typing.
export const socket = defineSocket({
  receive: ChatIn,
  send: ChatOut,
  upgrade: ({ request, params }) => chatMember(request, String(params.id)),
  open(ws) {
    ws.join(chatTopic(ws.data.disputeId));
  },
  message(ws) {
    ws.broadcast(chatTopic(ws.data.disputeId), { type: "typing", role: ws.data.role });
  },
});

export function title(): string {
  return "Dispute";
}

const REOPENABLE = new Set(["resolved", "rejected"]);

export default function DisputePage({ data }: PageProps<typeof loader>): Node {
  const thread = state<DisputeThread>(data);
  const chat = disputeChat(
    data.id,
    "passenger",
    (message, status) => (thread.value = withMessage(thread.value, message, status)),
    async () => (thread.value = await disputeThread(data.id)),
  );
  const open = compute(
    () => !REOPENABLE.has(thread.value.status) && thread.value.status !== "closed",
  );

  async function write(text: string, reopen: boolean): Promise<string | null> {
    const result = await passengerWrite({ id: data.id, text, reopen });
    thread.value = await disputeThread(data.id);
    return result.error;
  }

  return (
    <div className="grid max-w-3xl gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-3xl font-bold">
          {DISPUTE_CATEGORIES[data.category as keyof typeof DISPUTE_CATEGORIES]}
        </h1>
        <DisputeStatus status={compute(() => thread.value.status)} />
      </div>
      <p className="text-muted">
        PNR{" "}
        <a className="font-mono underline" href={`/bookings/${data.pnr}`}>
          {data.pnr}
        </a>
      </p>
      <Card className="grid gap-4 p-4">
        <MessageList messages={compute(() => thread.value.messages)} me="passenger" />
        <ChatLine live={chat.live} otherTyping={chat.otherTyping} other="The operator" />
        <Show when={open}>
          <Composer
            placeholder="Write to the operator"
            action="Send"
            send={(text) => write(text, false)}
            typed={chat.typed}
          />
        </Show>
        <Show when={compute(() => REOPENABLE.has(thread.value.status))}>
          <div className="grid gap-2 border-t border-line pt-3">
            <p className="text-sm text-muted">
              Not settled? You can reopen this dispute within 7 days of its outcome.
            </p>
            <Composer
              placeholder="Why it is not settled"
              action="Reopen"
              send={(text) => write(text, true)}
            />
          </div>
        </Show>
        <Show when={compute(() => thread.value.status === "closed")}>
          <p className="text-sm text-muted">This dispute is closed.</p>
        </Show>
      </Card>
    </div>
  );
}
