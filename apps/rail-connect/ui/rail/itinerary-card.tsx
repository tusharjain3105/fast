import type { PlannedOption } from "../../server/planner.server";
import type { Risk } from "../../server/domain/planner/types";
import { cx } from "../cx";
import { formatDuration, formatRupees } from "../format";
import { statusLabel } from "./availability-strip";
import { expectedLabel } from "./live-line";

const KIND: Record<PlannedOption["kind"], string> = {
  direct: "Direct",
  split: "Same train, two tickets",
  connection: "One change",
  transfer: "Change by road",
};

const RISK: Record<Risk, string> = {
  "tight-connection": "Tight change",
  "waitlisted-leg": "Waitlisted leg",
  "rac-leg": "RAC leg",
  "overnight-wait": "Overnight wait",
  "road-transfer": "Road transfer",
};

const istDay = (epoch: number): number =>
  Math.floor(Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(epoch)}T00:00:00Z`) / 86_400_000);

/** "08:30" on the trip's first day, "08:30 +1" on the next: long trips cross midnight. */
function clock(epoch: number, start: number): string {
  const days = istDay(epoch) - istDay(start);
  return days > 0 ? `${expectedLabel(epoch)} +${days}` : expectedLabel(epoch);
}

function tone(kind: string): string {
  if (kind === "AVAILABLE") return "text-cnf";
  if (kind === "RAC") return "text-rac";
  return "text-wl";
}

export function ItineraryCard({ option }: { option: PlannedOption }): Node {
  return (
    <article data-testid="itinerary" className="grid gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">{KIND[option.kind]}</span>
        <span className="tabular font-display text-lg font-semibold">
          {formatDuration(option.durationMin)} · {formatRupees(option.fare)}
        </span>
      </header>
      <ol className="grid gap-2">
        {option.legs.map((leg, index) => (
          <li className="grid gap-1">
            {index > 0 ? (
              <p className="border-l-2 border-dashed border-line pl-3 text-xs text-muted">
                {option.transfer !== undefined
                  ? `${option.transfer.km} km by road, ${option.transfer.fromCode} to ${option.transfer.toCode}`
                  : `Change at ${leg.fromCode}`}
              </p>
            ) : null}
            <div className="grid grid-cols-[1fr_auto] items-baseline gap-2">
              <span>
                <span className="font-mono text-sm text-muted">{leg.train}</span>{" "}
                <span className="font-display font-semibold">
                  {leg.fromCode} {clock(leg.departs, option.departs)} → {leg.toCode} {clock(leg.arrives, option.departs)}
                </span>
              </span>
              <span className={cx("tabular text-sm font-semibold", tone(leg.seats.kind))}>
                {leg.cls} {statusLabel(leg.seats)}
              </span>
            </div>
          </li>
        ))}
      </ol>
      <p className="text-sm">{option.explanation}</p>
      <footer className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-cnf">{option.reason}</span>
        {option.risks.map((risk) => (
          <span className="rounded border border-line px-1.5 text-xs text-muted">{RISK[risk]}</span>
        ))}
      </footer>
    </article>
  ) as Node;
}
