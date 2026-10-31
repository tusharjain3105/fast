import { compute, For, type LoaderArgs, type PageProps, searchParam, Show } from "@fast/core";

import { type ClassCode, type QuotaCode, railConfig } from "../../configs/rail.config";
import { addDays, todayInIndia, validateJourneyDate } from "../../server/domain/dates";
import { resolveStation } from "../../server/domain/resolve.server";
import { type BookableOption, searchWithSeats } from "../../server/domain/search.server";
import { rememberSearch } from "../../stores/recent-searches";
import { formatDate } from "../../ui/format";
import { Card } from "../../ui/primitives";
import { inputClass, Label } from "../../ui/primitives/field";
import { SearchForm } from "../../ui/rail/search-form";
import { TrainCard } from "../../ui/rail/train-card";

// Seat counts change with every booking, so search renders per request (see docs/gaps.md:
// a <Dynamic> hole cannot load server data).
export const renderMode = "ssr";

const CLASSES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"] as const;
const QUOTAS = ["GN", "TQ", "PT", "LD", "SS"] as const;
const SORTS = ["dep", "dur", "arr"] as const;
const WINDOWS = ["all", "morning", "afternoon", "evening", "night"] as const;
type Window = (typeof WINDOWS)[number];

interface SearchData {
  from: { code: string; name: string } | null;
  to: { code: string; name: string } | null;
  fromText: string;
  toText: string;
  date: string;
  quota: QuotaCode;
  today: string;
  error: string | null;
  options: BookableOption[];
}

export function loader({ query }: LoaderArgs<"/search">): SearchData {
  const today = todayInIndia();
  const fromText = query.from ?? "";
  const toText = query.to ?? "";
  const date = query.date ?? addDays(today, 1);
  const quota: QuotaCode = (QUOTAS as readonly string[]).includes(query.quota ?? "")
    ? (query.quota as QuotaCode)
    : "GN";
  const from = resolveStation(fromText);
  const to = resolveStation(toText);
  const base = {
    from: from === null ? null : { code: from.code, name: from.name },
    to: to === null ? null : { code: to.code, name: to.name },
    fromText,
    toText,
    date,
    quota,
    today,
    options: [] as BookableOption[],
  };
  if (from === null) return { ...base, error: `We could not find a station called "${fromText}".` };
  if (to === null) return { ...base, error: `We could not find a station called "${toText}".` };
  if (from.code === to.code) return { ...base, error: "From and To are the same station." };
  const check = validateJourneyDate(date, today);
  if (!check.ok) {
    const reasons = {
      past: "That date has passed. Pick a date from today onwards.",
      "beyond-arp": `Bookings open ${railConfig.arpDays} days ahead. Pick an earlier date.`,
      invalid: "That is not a valid date.",
    };
    return { ...base, error: reasons[check.reason] };
  }
  return { ...base, error: null, options: searchWithSeats(from.code, to.code, date, quota) };
}

export function title(_params: unknown, { data }: { data: SearchData }): string {
  return data.from !== null && data.to !== null
    ? `${data.from.code} to ${data.to.code}`
    : "Search trains";
}

function inWindow(minutes: number, window: Window): boolean {
  const hour = Math.floor(minutes / 60);
  if (window === "morning") return hour >= 4 && hour < 12;
  if (window === "afternoon") return hour >= 12 && hour < 16;
  if (window === "evening") return hour >= 16 && hour < 20;
  if (window === "night") return hour >= 20 || hour < 4;
  return true;
}

export default function Search({ data }: PageProps<typeof loader>): Node {
  const cls = searchParam("cls", { ...searchParam.oneOf(["", ...CLASSES] as const), default: "" });
  const sort = searchParam("sort", { ...searchParam.oneOf(SORTS), default: "dep" });
  const window = searchParam("window", { ...searchParam.oneOf(WINDOWS), default: "all" });
  // Availability is per quota: a change re-runs the loader.
  const quota = searchParam("quota", { ...searchParam.oneOf(QUOTAS), default: "GN", reload: true });

  const shown = compute(() => {
    const wanted = cls.value;
    const list = data.options.filter(
      (option) =>
        (wanted === "" || option.classes.includes(wanted as ClassCode)) &&
        inWindow(option.dep.min, window.value),
    );
    const arrival = (option: BookableOption): number =>
      (option.arr.day - option.dep.day) * 1440 + option.arr.min;
    const key = {
      dep: (option: BookableOption) => option.dep.min,
      dur: (option: BookableOption) => option.durationMin,
      arr: arrival,
    }[sort.value];
    return [...list].sort((a, b) => key(a) - key(b));
  });

  // Remembered in the browser once the page is live: only a search that found its stations.
  function remember(): void {
    if (data.error !== null || data.from === null || data.to === null) return;
    rememberSearch({
      from: data.from.code,
      fromName: data.from.name,
      to: data.to.code,
      toName: data.to.name,
      date: data.date,
    });
  }

  return (
    // A tick after mount: the stored list is applied right after hydration (PRD-140), and a
    // write before that would be replaced by it.
    <div className="grid min-w-0 gap-5" onMount={() => setTimeout(remember)}>
      <section className="grid gap-1">
        <h1 className="font-display text-3xl font-bold md:text-4xl">
          {data.from?.code ?? data.fromText} <span className="text-muted">→</span>{" "}
          {data.to?.code ?? data.toText}
        </h1>
        <p className="text-muted">
          {data.from !== null && data.to !== null ? `${data.from.name} to ${data.to.name}, ` : ""}
          {data.error === null ? formatDate(data.date) : ""}
        </p>
      </section>

      <details
        className="group rounded-[var(--radius-card)] border border-line bg-surface"
        open={data.error !== null || undefined}
      >
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Change search</summary>
        <div className="border-t border-line p-4">
          <SearchForm
            from={data.from === null ? data.fromText : `${data.from.code} · ${data.from.name}`}
            to={data.to === null ? data.toText : `${data.to.code} · ${data.to.name}`}
            date={data.date}
            minDate={data.today}
            maxDate={addDays(data.today, railConfig.arpDays)}
          />
        </div>
      </details>

      <Show when={data.error !== null}>
        <p role="alert" className="rounded-lg border border-wl/40 bg-wl/10 px-4 py-3 text-sm">
          {data.error}
        </p>
      </Show>

      <Show when={data.error === null}>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
          <div className="grid gap-1">
            <Label for="filter-quota">Quota</Label>
            <select id="filter-quota" className={inputClass} bind:value={quota}>
              <option value="GN">General</option>
              <option value="TQ">Tatkal</option>
              <option value="PT">Premium Tatkal</option>
              <option value="LD">Ladies</option>
              <option value="SS">Senior citizen</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label for="filter-cls">Class</Label>
            <select id="filter-cls" className={inputClass} bind:value={cls}>
              <option value="">All classes</option>
              {CLASSES.map((code) => (
                <option value={code}>{code}</option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <Label for="filter-window">Departure</Label>
            <select id="filter-window" className={inputClass} bind:value={window}>
              <option value="all">Any time</option>
              <option value="morning">Morning (04 to 12)</option>
              <option value="afternoon">Afternoon (12 to 16)</option>
              <option value="evening">Evening (16 to 20)</option>
              <option value="night">Night (20 to 04)</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label for="filter-sort">Sort by</Label>
            <select id="filter-sort" className={inputClass} bind:value={sort}>
              <option value="dep">Departure</option>
              <option value="dur">Duration</option>
              <option value="arr">Arrival</option>
            </select>
          </div>
        </div>

        <p className="text-sm text-muted" aria-live="polite">
          {compute(() => `${shown.value.length} of ${data.options.length} trains`)}
        </p>

        <Show
          when={compute(() => shown.value.length > 0)}
          fallback={
            <Card className="grid gap-1 p-6 text-center" data-testid="no-trains">
              <p className="font-semibold">No direct trains for this search.</p>
              <p className="text-sm text-muted">
                The trip planner finds split tickets on the same train and connections.
              </p>
              <a
                href={`/plan?from=${data.from?.code ?? ""}&to=${data.to?.code ?? ""}&date=${data.date}`}
                className="mx-auto w-fit font-semibold underline"
              >
                Plan a trip with a change
              </a>
            </Card>
          }
        >
          <div className="grid min-w-0 gap-3">
            <For each={shown}>
              {(option: BookableOption) => (
                <TrainCard
                  key={option.number}
                  option={option}
                  fromCode={data.from?.code ?? ""}
                  toCode={data.to?.code ?? ""}
                  date={data.date}
                  quota={data.quota}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
