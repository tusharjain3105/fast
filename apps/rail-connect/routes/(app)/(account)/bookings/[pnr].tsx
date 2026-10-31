import {
  compute,
  error,
  For,
  type LoaderArgs,
  type PageProps,
  query,
  Show,
  state,
} from "@fast/core";

import { booking } from "../../../../flows/booking.flow";
import { currentUser } from "../../../../server/auth/session.server";
import {
  type BookingDetails,
  bookingFor,
  myBooking,
  type PassengerRow,
  refundPreview,
} from "../../../../server/booking.server";
import { cx } from "../../../../ui/cx";
import { formatDate, formatRupees } from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";
import { Dialog } from "../../../../ui/primitives/dialog";
import { ClassChip } from "../../../../ui/rail/class-chip";

export function loader({ params }: LoaderArgs<"/bookings/[pnr]">): BookingDetails {
  const user = currentUser();
  const details = user === null ? null : bookingFor(params.pnr, user.id);
  if (details === null) throw error(404, "No such booking");
  return details;
}

export function title(_params: unknown, { data }: { data: BookingDetails }): string {
  return `PNR ${data.pnr}`;
}

const STATUS_TONE: Record<string, string> = {
  CONFIRMED: "text-cnf",
  RAC: "text-rac",
  WAITLISTED: "text-wl",
  HELD: "text-muted",
  PAYING: "text-muted",
  LAPSED: "text-regret",
  CANCELLED: "text-regret",
  FAILED: "text-wl",
  ABANDONED: "text-regret",
};

function tone(passengerStatus: string): string {
  if (passengerStatus.startsWith("CNF")) return "text-cnf";
  if (passengerStatus.startsWith("RAC")) return "text-rac";
  if (passengerStatus.startsWith("CAN")) return "text-regret";
  return "text-wl";
}

export default function BookingPage({ data }: PageProps<typeof loader>): Node {
  // The run streams its steps; each step re-reads the booking's rows (statuses live in tables).
  const run = booking.use({ pnr: data.pnr });
  const fresh = query(
    async () => {
      void run.rev;
      return myBooking(data.pnr);
    },
    { key: `booking-${data.pnr}` },
  );
  const details = compute(() => fresh.data.value ?? data);
  const cancellable = compute(() =>
    ["CONFIRMED", "RAC", "WAITLISTED"].includes(details.value.status),
  );
  const chosen = state<number[]>([]);
  const preview = state<{ refund: number; charge: number } | null>(null);
  const confirming = state(false);

  function toggle(seq: number, on: boolean): void {
    const rest = chosen.peek().filter((item) => item !== seq);
    chosen.value = on ? [...rest, seq] : rest;
  }

  async function review(): Promise<void> {
    preview.value = await refundPreview(data.pnr, [...chosen.peek()]);
    confirming.value = true;
  }

  async function cancel(): Promise<void> {
    await run.send("cancel", { passengers: [...chosen.peek()] });
    confirming.value = false;
    chosen.value = [];
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
      <section className="grid gap-4">
        <div className="grid gap-1">
          <p className="font-mono text-sm text-muted">PNR {data.pnr}</p>
          <h1 className="font-display text-3xl font-bold">
            {data.fromCode} <span className="text-muted">→</span> {data.toCode}
          </h1>
          <p className="text-muted">
            <span className="font-mono">{data.train}</span> {data.trainName},{" "}
            {formatDate(data.journeyDate)}
          </p>
          <a
            href={`/trains/${data.train}/live?date=${data.runDate}`}
            className="w-fit text-sm font-semibold underline"
          >
            Where is my train
          </a>
        </div>

        <Card className="grid gap-3 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span
              data-testid="booking-status"
              aria-live="polite"
              className={compute(() =>
                cx("font-display text-2xl font-bold", STATUS_TONE[details.value.status] ?? ""),
              )}
            >
              {compute(() => details.value.status)}
            </span>
            <Show
              when={compute(
                () => details.value.status === "PAYING" && details.value.intent !== null,
              )}
            >
              <a
                href={compute(() => `/gateway/${details.value.intent ?? ""}`)}
                className="text-sm font-semibold underline"
              >
                Complete payment
              </a>
            </Show>
          </div>
          <ul className="divide-y divide-line">
            <For each={compute(() => details.value.passengers)}>
              {(passenger: PassengerRow) => (
                <li
                  key={`${passenger.seq}-${passenger.currentStatus}`}
                  data-testid="passenger"
                  className="grid grid-cols-[1fr_auto] items-center gap-2 py-2"
                >
                  <label className="flex items-center gap-3">
                    <Show
                      when={compute(
                        () => cancellable.value && !passenger.currentStatus.startsWith("CAN"),
                      )}
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--color-action)]"
                        onChange={(_event: Event, el: HTMLInputElement) =>
                          toggle(passenger.seq, el.checked)
                        }
                      />
                    </Show>
                    <span>
                      {passenger.name}{" "}
                      <span className="text-sm text-muted">
                        {passenger.age} {passenger.gender}
                      </span>
                    </span>
                  </label>
                  <span
                    className={cx(
                      "tabular font-mono text-sm font-semibold",
                      tone(passenger.currentStatus),
                    )}
                  >
                    {passenger.currentStatus}
                  </span>
                </li>
              )}
            </For>
          </ul>
          <Show when={cancellable}>
            <div className="flex justify-end">
              <Button
                variant="danger"
                size="sm"
                disabled={compute(() => chosen.value.length === 0)}
                onClick={() => void review()}
              >
                Cancel selected
              </Button>
            </div>
          </Show>
          <Show when={compute(() => details.value.refunds.length > 0)}>
            <div className="grid gap-1 border-t border-line pt-3 text-sm">
              <h2 className="font-semibold">Refunds</h2>
              <For each={compute(() => details.value.refunds)}>
                {(refundRow: { id: string; amount: number; status: string; reason: string }) => (
                  <p
                    key={`${refundRow.id}-${refundRow.status}`}
                    data-testid="refund"
                    className="flex justify-between gap-2"
                  >
                    <span className="text-muted">{refundRow.reason}</span>
                    <span className="tabular font-semibold">
                      {formatRupees(refundRow.amount)}{" "}
                      {refundRow.status === "paid"
                        ? "refunded"
                        : refundRow.status.replace("_", " ")}
                    </span>
                  </p>
                )}
              </For>
            </div>
          </Show>
        </Card>
      </section>
      <Dialog
        open={confirming}
        onClose={() => (confirming.value = false)}
        title="Cancel these passengers?"
      >
        <p className="text-sm">
          {compute(() =>
            preview.value === null
              ? ""
              : `Refund ${formatRupees(preview.value.refund)} (cancellation charge ${formatRupees(preview.value.charge)}).`,
          )}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => (confirming.value = false)}>
            Keep booking
          </Button>
          <Button variant="danger" disabled={run.pending} onClick={() => void cancel()}>
            Yes, cancel
          </Button>
        </div>
      </Dialog>
      <aside>
        <Card className="grid gap-2 p-4 text-sm">
          <div className="flex items-center justify-between">
            <ClassChip cls={data.cls as "3A"} />
            <span className="text-muted">{data.quota} quota</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Total fare</span>
            <span className="tabular font-semibold">{formatRupees(data.fare)}</span>
          </div>
          <a
            href={`/disputes/new?pnr=${data.pnr}`}
            className="border-t border-line pt-2 text-action underline-offset-2 hover:underline"
          >
            Report a problem with this booking
          </a>
        </Card>
      </aside>
    </div>
  );
}
