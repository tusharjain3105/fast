import {
  compute,
  error,
  For,
  form,
  isValidationError,
  type LoaderArgs,
  type PageProps,
  Show,
} from "@fast/core";

import { type ClassCode, type QuotaCode, railConfig } from "../../../../configs/rail.config";
import { currentUser } from "../../../../server/auth/session.server";
import { holdBooking } from "../../../../server/booking.server";
import { addDays, todayInIndia, validateJourneyDate } from "../../../../server/domain/dates";
import { fareFor } from "../../../../server/domain/fares";
import type { Availability } from "../../../../server/domain/inventory.server";
import { searchWithSeats } from "../../../../server/domain/search.server";
import { bookingWindow } from "../../../../server/domain/tatkal";
import {
  dayLabel,
  formatDate,
  formatDuration,
  formatMinutes,
  formatRupees,
} from "../../../../ui/format";
import { Card, inputClass, Label } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";
import { statusLabel } from "../../../../ui/rail/availability-strip";
import { ClassChip } from "../../../../ui/rail/class-chip";

export const title = "Book";

const CLASSES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"];
const QUOTAS = ["GN", "TQ", "PT", "LD", "SS"];

interface BookData {
  train: string;
  trainName: string;
  date: string;
  from: string;
  to: string;
  cls: ClassCode;
  quota: QuotaCode;
  depMin: number;
  arrMin: number;
  arrivalDay: string;
  durationMin: number;
  status: Availability;
  /** Per passenger, paise: the server prices the booking again when it holds seats. */
  farePerPassenger: number;
  maxPassengers: number;
  travellerName: string;
  tatkalOpensAt: string | null;
}

export function loader({ params, query }: LoaderArgs<"/book/[train]">): BookData {
  const date = query.date ?? "";
  const cls = (CLASSES.includes(query.cls ?? "") ? query.cls : "") as ClassCode;
  const quota = (QUOTAS.includes(query.quota ?? "") ? query.quota : "GN") as QuotaCode;
  if (!validateJourneyDate(date, todayInIndia()).ok || (cls as string) === "")
    throw error(404, "No such journey");
  const option = searchWithSeats(query.from ?? "", query.to ?? "", date, quota).find(
    (o) => o.number === params.train,
  );
  const seat = option?.seats.find((s) => s.cls === cls);
  if (option === undefined || seat === undefined)
    throw error(404, "This train does not run on that date");
  const tatkal = quota === "TQ" || quota === "PT";
  const window = bookingWindow({
    quota,
    cls,
    originDate: addDays(date, 1 - option.dep.day),
    now: new Date(),
  });
  return {
    train: option.number,
    trainName: option.name,
    date,
    from: query.from ?? "",
    to: query.to ?? "",
    cls,
    quota,
    depMin: option.dep.min,
    arrMin: option.arr.min,
    arrivalDay: dayLabel(option.arr.day - option.dep.day + 1),
    durationMin: option.durationMin,
    status: seat.status,
    farePerPassenger: fareFor({
      distanceKm: option.distanceKm,
      cls,
      quota,
      trainType: option.type,
      passengers: 1,
    }).perPassenger,
    maxPassengers: tatkal ? railConfig.tatkal.maxPassengers : railConfig.maxPassengers,
    travellerName: currentUser()?.name ?? "",
    tatkalOpensAt: window.open ? null : window.opensAt,
  };
}

const required = (label: string) => (value: string) =>
  value.trim().length >= 2 ? null : `Enter ${label}.`;

export default function Book({ data }: PageProps<typeof loader>): Node {
  const booking = form({
    fields: {
      passengers: {
        type: "array",
        initial: [{ name: data.travellerName, age: "", gender: "", berthPref: "any" }],
        fields: {
          name: { value: "", validate: required("the name as on the ID") },
          age: {
            value: "",
            validate: (value: string) =>
              /^\d{1,3}$/.test(value) && Number(value) >= 1 && Number(value) <= 120
                ? null
                : "Enter an age.",
          },
          gender: { value: "", validate: (value: string) => (value === "" ? "Choose one." : null) },
          berthPref: { value: "any" },
        },
      },
    },
    validateOn: "blur",
    async onSubmit() {
      // onSubmit's values hold the array field as its proxy, not an array (docs/gaps.md).
      const passengers = Array.from({ length: rows.length }, (_, index) => {
        const row = rows[index];
        return {
          name: row?.name.value ?? "",
          age: row?.age.value ?? "",
          gender: (row?.gender.value ?? "") as "M" | "F" | "T",
          berthPref: row?.berthPref.value ?? "any",
        };
      });
      try {
        const { intent } = await holdBooking({
          train: data.train,
          date: data.date,
          from: data.from,
          to: data.to,
          cls: data.cls,
          quota: data.quota,
          passengers: passengers.map((p) => ({
            ...p,
            age: Number(p.age),
            berthPref: p.berthPref as "any",
          })),
        });
        window.location.assign(`/gateway/${intent}`);
      } catch (cause) {
        throw new Error(
          isValidationError(cause)
            ? cause.issues.map((issue) => issue.message).join(" ")
            : cause instanceof Error
              ? cause.message
              : "Something went wrong.",
        );
      }
    },
  });
  // The array field is a proxy, not an array: rows render from its indexes.
  const rows = booking.passengers as unknown as {
    length: number;
    add(values?: object): void;
    remove(index: number): void;
    [index: number]: {
      name: { value: string; error: string | null };
      age: { value: string; error: string | null };
      gender: { value: string; error: string | null };
      berthPref: { value: string };
    };
  };
  const indexes = compute(() => Array.from({ length: rows.length }, (_, index) => index));
  const total = compute(() => data.farePerPassenger * rows.length);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
      <section className="grid gap-4">
        <div className="grid gap-1">
          <h1 className="font-display text-3xl font-bold">
            <span className="font-mono text-2xl text-muted">{data.train}</span> {data.trainName}
          </h1>
          <p className="text-muted">
            {data.from} {formatMinutes(data.depMin)} to {data.to} {formatMinutes(data.arrMin)}
            {data.arrivalDay === "" ? "" : ` (${data.arrivalDay})`},{" "}
            {formatDuration(data.durationMin)}, {formatDate(data.date)}
          </p>
        </div>

        <Show when={data.tatkalOpensAt !== null}>
          <p role="alert" className="rounded-lg border border-rac/40 bg-rac/10 px-4 py-3 text-sm">
            Tatkal for this train opens at {data.tatkalOpensAt?.slice(11, 16)} IST on{" "}
            {data.tatkalOpensAt?.slice(0, 10)}.
          </p>
        </Show>

        <form
          className="grid gap-4"
          onSubmit={(event: Event) => {
            event.preventDefault();
            void booking.submit();
          }}
        >
          <For each={indexes}>
            {(index: number) => (
              <Card key={String(index)} className="grid gap-3 p-4" data-testid="passenger-form">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold">Passenger {index + 1}</h2>
                  <Show when={compute(() => rows.length > 1)}>
                    <Button variant="ghost" size="sm" onClick={() => rows.remove(index)}>
                      Remove
                    </Button>
                  </Show>
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_6rem_8rem]">
                  <div className="grid gap-1">
                    <Label for={`name-${index}`}>Name</Label>
                    <input
                      id={`name-${index}`}
                      autocomplete="name"
                      className={inputClass}
                      value={compute(() => rows[index]?.name.value ?? "")}
                      onInput={(_event: Event, el: HTMLInputElement) => {
                        const field = rows[index]?.name;
                        if (field !== undefined) field.value = el.value;
                      }}
                    />
                    <p className="min-h-4 text-xs text-wl">
                      {compute(() => rows[index]?.name.error ?? "")}
                    </p>
                  </div>
                  <div className="grid gap-1">
                    <Label for={`age-${index}`}>Age</Label>
                    <input
                      id={`age-${index}`}
                      inputmode="numeric"
                      className={inputClass}
                      value={compute(() => rows[index]?.age.value ?? "")}
                      onInput={(_event: Event, el: HTMLInputElement) => {
                        const field = rows[index]?.age;
                        if (field !== undefined) field.value = el.value;
                      }}
                    />
                    <p className="min-h-4 text-xs text-wl">
                      {compute(() => rows[index]?.age.error ?? "")}
                    </p>
                  </div>
                  <div className="grid gap-1">
                    <Label for={`gender-${index}`}>Gender</Label>
                    <select
                      id={`gender-${index}`}
                      className={inputClass}
                      onChange={(_event: Event, el: HTMLSelectElement) => {
                        const field = rows[index]?.gender;
                        if (field !== undefined) field.value = el.value;
                      }}
                    >
                      <option value="">Choose</option>
                      <option value="F">Female</option>
                      <option value="M">Male</option>
                      <option value="T">Transgender</option>
                    </select>
                    <p className="min-h-4 text-xs text-wl">
                      {compute(() => rows[index]?.gender.error ?? "")}
                    </p>
                  </div>
                </div>
                <div className="grid gap-1 sm:max-w-xs">
                  <Label for={`berth-${index}`}>Berth preference</Label>
                  <select
                    id={`berth-${index}`}
                    className={inputClass}
                    onChange={(_event: Event, el: HTMLSelectElement) => {
                      const field = rows[index]?.berthPref;
                      if (field !== undefined) field.value = el.value;
                    }}
                  >
                    <option value="any">No preference</option>
                    <option value="LB">Lower</option>
                    <option value="MB">Middle</option>
                    <option value="UB">Upper</option>
                    <option value="SL">Side lower</option>
                    <option value="SU">Side upper</option>
                    <option value="WS">Window seat</option>
                  </select>
                </div>
              </Card>
            )}
          </For>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={compute(() => rows.length >= data.maxPassengers)}
              onClick={() => rows.add({ name: "", age: "", gender: "", berthPref: "any" })}
            >
              Add passenger
            </Button>
            <span className="text-sm text-muted">Up to {data.maxPassengers} per booking.</span>
          </div>

          <Show when={compute(() => booking.submitError !== null)}>
            <p role="alert" className="rounded-lg border border-wl/40 bg-wl/10 px-4 py-3 text-sm">
              {compute(() =>
                booking.submitError instanceof Error ? booking.submitError.message : "",
              )}
            </p>
          </Show>

          <Button
            type="submit"
            size="lg"
            disabled={compute(() => booking.submitting || data.tatkalOpensAt !== null)}
          >
            {compute(() =>
              booking.submitting
                ? "Holding seats..."
                : `Continue to pay ${formatRupees(total.value)}`,
            )}
          </Button>
        </form>
      </section>

      <aside>
        <Card className="grid gap-3 p-4">
          <div className="flex items-center justify-between">
            <ClassChip cls={data.cls} />
            <span className="text-sm text-muted">
              {data.quota === "GN" ? "General quota" : `${data.quota} quota`}
            </span>
          </div>
          <p className="text-sm">
            Now: <span className="font-semibold">{statusLabel(data.status)}</span>
          </p>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt className="text-muted">Fare per passenger</dt>
            <dd className="tabular text-right">{formatRupees(data.farePerPassenger)}</dd>
            <dt className="text-muted">Passengers</dt>
            <dd className="tabular text-right">{compute(() => String(rows.length))}</dd>
            <dt className="font-semibold">Total</dt>
            <dd data-testid="fare-total" className="tabular text-right font-semibold">
              {compute(() => formatRupees(total.value))}
            </dd>
          </dl>
          <p className="text-xs text-muted">Seats are held for 10 minutes while you pay.</p>
        </Card>
      </aside>
    </div>
  );
}
