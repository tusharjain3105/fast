import { compute, For, form, isValidationError, Show } from "@fast/core";

import { bookingDraft } from "../../stores/booking-draft";
import { formatRupees } from "../format";
import { Card, inputClass, Label } from "../primitives";
import { Button } from "../primitives/button";
import { read } from "../read";

export interface PassengerDetails {
  name: string;
  age: number;
  gender: "M" | "F" | "T";
  berthPref: "any" | "LB" | "MB" | "UB" | "SL" | "SU" | "WS" | "MS" | "AS";
}

export interface PassengerFormProps {
  travellerName: string;
  maxPassengers: number;
  /** Per passenger, paise, for the running total. */
  farePerPassenger: number;
  /** Shown instead of booking (a Tatkal window not open yet); null to allow it. */
  blocked: string | null;
  /** Holds the seats and answers the URL to pay at. */
  submit: (passengers: PassengerDetails[]) => Promise<string>;
  /** The journey this form books (the page's URL): what is typed is kept across a reload. */
  draftKey?: string;
}

const required = (label: string) => (value: string) =>
  value.trim().length >= 2 ? null : `Enter ${label}.`;

/** The passengers of a booking or a trip: 1 to 6 people, checked as they are typed. */
export function PassengerForm(data: PassengerFormProps): Node {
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
        const next = await data.submit(
          passengers.map((p) => ({ ...p, age: Number(p.age), berthPref: p.berthPref as "any" })),
        );
        // Booked: the next form for this journey starts empty.
        bookingDraft.value = null;
        window.location.assign(next);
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

  // Every field as typed, for the draft.
  const typed = compute(() =>
    indexes.value.map((index) => ({
      name: rows[index]?.name.value ?? "",
      age: rows[index]?.age.value ?? "",
      gender: rows[index]?.gender.value ?? "",
      berthPref: (rows[index]?.berthPref.value ?? "any") as PassengerDetails["berthPref"],
    })),
  );

  function restoreDraft(): void {
    const journey = read(data.draftKey);
    if (journey === undefined) return;
    const draft = bookingDraft.value;
    if (draft !== null && draft.journey === journey) {
      draft.passengers.forEach((passenger, index) => {
        if (index >= rows.length) rows.add({ name: "", age: "", gender: "", berthPref: "any" });
        const row = rows[index];
        if (row === undefined) return;
        row.name.value = passenger.name;
        row.age.value = passenger.age;
        row.gender.value = passenger.gender;
        row.berthPref.value = passenger.berthPref;
      });
    }
    // Saving starts after the restore, so the empty form never overwrites a draft.
    typed.subscribe(
      (passengers) => (bookingDraft.value = { journey, passengers: [...passengers] }),
    );
  }

  return (
    <form
      className="grid gap-4"
      // The stored draft is applied right after hydration (PRD-140), so read it a tick later.
      onMount={() => setTimeout(restoreDraft)}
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
          {compute(() => (booking.submitError instanceof Error ? booking.submitError.message : ""))}
        </p>
      </Show>

      <p className="flex justify-between text-sm">
        <span className="text-muted">
          Total for {compute(() => String(rows.length))} passengers
        </span>
        <span data-testid="fare-total" className="tabular font-semibold">
          {compute(() => formatRupees(total.value))}
        </span>
      </p>
      <Button
        type="submit"
        size="lg"
        disabled={compute(() => booking.submitting || data.blocked !== null)}
      >
        {compute(() =>
          booking.submitting ? "Holding seats..." : `Continue to pay ${formatRupees(total.value)}`,
        )}
      </Button>
    </form>
  ) as Node;
}
