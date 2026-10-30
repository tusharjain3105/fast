import type { TrainOption } from "../../server/domain/search.server";
import { dayLabel, formatDuration, formatMinutes } from "../format";
import { ClassChip } from "./class-chip";

const TYPE_LABELS: Record<string, string> = {
  Raj: "Rajdhani",
  Shtb: "Shatabdi",
  JShtb: "Jan Shatabdi",
  Drnt: "Duronto",
  GR: "Garib Rath",
  SF: "Superfast",
  Exp: "Express",
  Mail: "Mail",
  SKr: "Sampark Kranti",
};

export interface TrainCardProps {
  option: TrainOption;
  fromCode: string;
  toCode: string;
}

export function TrainCard({ option, fromCode, toCode }: TrainCardProps): Node {
  // Days are counted from the train's origin; the traveller counts from their own departure.
  const arrivalDay = dayLabel(option.arr.day - option.dep.day + 1);
  return (
    <article
      data-testid={`train-${option.number}`}
      className="grid gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-sm text-muted">{option.number}</span>
          <a href={`/trains/${option.number}`} className="font-semibold hover:underline">
            {option.name}
          </a>
        </div>
        <span className="text-xs uppercase tracking-wide text-muted">
          {TYPE_LABELS[option.type] ?? option.type}
        </span>
      </header>
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-3 md:max-w-xl">
        <div className="grid">
          <span
            data-testid="dep-time"
            className="tabular font-display text-3xl font-semibold leading-none"
          >
            {formatMinutes(option.dep.min)}
          </span>
          <span className="font-display text-sm text-muted">{fromCode}</span>
        </div>
        <div className="grid justify-items-center gap-1">
          <span
            data-testid="duration"
            data-minutes={String(option.durationMin)}
            className="tabular text-xs text-muted"
          >
            {formatDuration(option.durationMin)}
          </span>
          <span
            aria-hidden="true"
            className="h-0.5 w-full bg-[repeating-linear-gradient(90deg,var(--color-line)_0_6px,transparent_6px_10px)]"
          />
          <span className="tabular text-xs text-muted">{option.distanceKm} km</span>
        </div>
        <div className="grid justify-items-end">
          <span className="tabular font-display text-3xl font-semibold leading-none">
            {formatMinutes(option.arr.min)}
            {arrivalDay === "" ? null : (
              <sup className="ml-1 font-body text-xs font-normal text-muted">{arrivalDay}</sup>
            )}
          </span>
          <span className="font-display text-sm text-muted">{toCode}</span>
        </div>
      </div>
      <footer className="flex flex-wrap gap-1.5">
        {option.classes.map((cls) => (
          <ClassChip cls={cls} />
        ))}
      </footer>
    </article>
  ) as Node;
}
