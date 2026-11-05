import {
  compute,
  ErrorBoundary,
  For,
  type LoaderArgs,
  type PageProps,
  query,
  Show,
} from "@fast/core";

import { railConfig } from "../../configs/rail.config";
import { addDays, todayInIndia, validateJourneyDate } from "../../server/domain/dates";
import { resolveStation } from "../../server/domain/resolve.server";
import {
  planConnections,
  planDirect,
  type PlannedOption,
  planSplit,
} from "../../server/planner.server";
import { formatDate } from "../../ui/format";
import { Card, inputClass, Label, Skeleton } from "../../ui/primitives";
import { Button } from "../../ui/primitives/button";
import { ItineraryCard } from "../../ui/rail/itinerary-card";

export const title = "Plan a trip";

const CLASSES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"] as const;
type Cls = (typeof CLASSES)[number];

interface PlanData {
  from: string;
  to: string;
  fromName: string;
  toName: string;
  date: string;
  today: string;
  cls: Cls;
  prefer: "fastest" | "cheapest" | "fewest-changes";
  fail: string | undefined;
  error: string | null;
}

export function loader({ query: q }: LoaderArgs<"/plan">): PlanData {
  const today = todayInIndia();
  const from = resolveStation(q.from ?? "");
  const to = resolveStation(q.to ?? "");
  const date = q.date ?? addDays(today, 1);
  const cls = (CLASSES as readonly string[]).includes(q.cls ?? "") ? (q.cls as Cls) : "3A";
  const prefer = q.prefer === "cheapest" || q.prefer === "fewest-changes" ? q.prefer : "fastest";
  const base = {
    from: from?.code ?? "",
    to: to?.code ?? "",
    fromName: from?.name ?? "",
    toName: to?.name ?? "",
    date,
    today,
    cls,
    prefer,
    fail: q.fail,
  } as const;
  if (q.from === undefined && q.to === undefined) return { ...base, error: null };
  if (from === null || to === null) return { ...base, error: "Enter both stations." };
  if (from.code === to.code) return { ...base, error: "From and To are the same station." };
  if (!validateJourneyDate(date, today).ok)
    return { ...base, error: `Pick a date within the next ${railConfig.arpDays} days.` };
  return { ...base, error: null };
}

function Batch(props: {
  id: string;
  title: string;
  empty: string;
  fetch: () => Promise<PlannedOption[]>;
}): Node {
  const batch = query(async () => props.fetch(), { key: `plan-${props.id}` });
  return (
    <section data-testid={`batch-${props.id}`} className="grid gap-3">
      <h2 className="font-display text-xl font-semibold">{props.title}</h2>
      <Show when={batch.loading}>
        <Skeleton className="h-32" />
      </Show>
      <Show when={compute(() => batch.error.value !== null)}>
        <p role="alert" className="rounded-lg border border-wl/40 bg-wl/10 px-4 py-3 text-sm">
          These options could not be worked out just now. The others below are unaffected.
        </p>
      </Show>
      <Show
        when={compute(
          () =>
            !batch.loading.value &&
            batch.error.value === null &&
            (batch.data.value ?? []).length === 0,
        )}
      >
        <p className="text-sm text-muted">{props.empty}</p>
      </Show>
      <For each={compute(() => batch.data.value ?? [])}>
        {(option: PlannedOption) => <ItineraryCard key={option.id} option={option} />}
      </For>
    </section>
  ) as Node;
}

export default function Plan({ data }: PageProps<typeof loader>): Node {
  const plan = {
    from: data.from,
    to: data.to,
    date: data.date,
    cls: data.cls,
    quota: "GN" as const,
    prefer: data.prefer,
    fail: data.fail,
  };
  const ready = data.error === null && data.from !== "" && data.to !== "";
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="font-display text-3xl font-bold">Plan a trip</h1>
        <p className="text-muted">
          When direct trains are full: the same train on two tickets, a change of train, or a short
          hop by road to a nearby station.
        </p>
      </div>
      <Card className="p-4">
        <form
          method="get"
          action="/plan"
          className="grid gap-3 sm:grid-cols-[1fr_1fr_10rem_8rem_10rem_auto] sm:items-end"
        >
          <div className="grid gap-1">
            <Label for="plan-from">From</Label>
            <input id="plan-from" name="from" value={data.from} required className={inputClass} />
          </div>
          <div className="grid gap-1">
            <Label for="plan-to">To</Label>
            <input id="plan-to" name="to" value={data.to} required className={inputClass} />
          </div>
          <div className="grid gap-1">
            <Label for="plan-date">Date</Label>
            <input
              id="plan-date"
              name="date"
              type="date"
              value={data.date}
              min={data.today}
              max={addDays(data.today, railConfig.arpDays)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-1">
            <Label for="plan-cls">Class</Label>
            <select id="plan-cls" name="cls" className={inputClass}>
              {CLASSES.map((cls) => (
                <option value={cls} selected={cls === data.cls || undefined}>
                  {cls}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <Label for="plan-prefer">Prefer</Label>
            <select id="plan-prefer" name="prefer" className={inputClass}>
              <option value="fastest" selected={data.prefer === "fastest" || undefined}>
                Fastest
              </option>
              <option value="cheapest" selected={data.prefer === "cheapest" || undefined}>
                Cheapest
              </option>
              <option
                value="fewest-changes"
                selected={data.prefer === "fewest-changes" || undefined}
              >
                Fewest changes
              </option>
            </select>
          </div>
          <Button type="submit" size="lg">
            Plan
          </Button>
        </form>
      </Card>
      <Show when={data.error !== null}>
        <p role="alert" className="rounded-lg border border-wl/40 bg-wl/10 px-4 py-3 text-sm">
          {data.error}
        </p>
      </Show>
      <Show when={ready}>
        <p className="text-muted">
          {data.fromName} to {data.toName}, {formatDate(data.date)}, {data.cls}
        </p>
        <ErrorBoundary fallback={() => <p role="alert">Direct trains could not be shown.</p>}>
          <Batch
            id="direct"
            title="Direct trains"
            empty="No direct train between these stations."
            fetch={() => planDirect(plan)}
          />
        </ErrorBoundary>
        <ErrorBoundary fallback={() => <p role="alert">Split journeys could not be shown.</p>}>
          <Batch
            id="split"
            title="Same train, two tickets"
            empty="No split journey on these trains."
            fetch={() => planSplit(plan)}
          />
        </ErrorBoundary>
        <ErrorBoundary fallback={() => <p role="alert">Connections could not be shown.</p>}>
          <Batch
            id="connections"
            title="With one change"
            empty="No connection within 8 hours."
            fetch={() => planConnections(plan)}
          />
        </ErrorBoundary>
      </Show>
    </div>
  );
}
