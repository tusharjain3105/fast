import type { QuotaCode } from "../../configs/rail.config";
import type { Availability } from "../../server/domain/inventory.server";
import type { BookableOption } from "../../server/domain/search.server";
import { cx } from "../cx";
import { formatRupees } from "../format";
import { read } from "../read";
import { ClassChip } from "./class-chip";

export function statusLabel(status: Availability): string {
  if (status.kind === "AVAILABLE") return `AVL ${status.count}`;
  if (status.kind === "RAC") return `RAC ${status.position}`;
  if (status.kind === "WL") return `WL ${status.position}`;
  return "REGRET";
}

const TONES: Record<Availability["kind"], string> = {
  AVAILABLE: "text-cnf",
  RAC: "text-rac",
  WL: "text-wl",
  REGRET: "text-regret",
};

export interface AvailabilityStripProps {
  option: BookableOption;
  fromCode: string;
  toCode: string;
  date: string;
  quota: QuotaCode;
}

export function AvailabilityStrip({
  option,
  fromCode,
  toCode,
  date,
  quota,
}: AvailabilityStripProps): Node {
  return (
    <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {option.seats.map((seat) => {
        const query = new URLSearchParams({
          date: read(date),
          from: read(fromCode),
          to: read(toCode),
          cls: seat.cls,
          quota: read(quota),
        });
        const bookable = seat.status.kind !== "REGRET";
        return (
          <li className="shrink-0">
            <a
              data-testid={`class-${seat.cls}`}
              href={bookable ? `/book/${option.number}?${query.toString()}` : undefined}
              aria-disabled={bookable ? undefined : "true"}
              className={cx(
                "grid min-w-28 gap-1 rounded-lg border border-line px-3 py-2",
                bookable ? "hover:border-action" : "opacity-60",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <ClassChip cls={seat.cls} />
                <span className="tabular text-sm font-semibold">{formatRupees(seat.fare)}</span>
              </span>
              <span className={cx("tabular text-sm font-semibold", TONES[seat.status.kind])}>
                {statusLabel(seat.status)}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  ) as Node;
}
