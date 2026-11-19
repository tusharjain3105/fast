import { batch, state } from "@fast/core";
import ArrowUpDown from "~icons/lucide/arrow-up-down";

import type { ClassCode } from "../../configs/rail.config";
import { inputClass, Label } from "../primitives";
import { Button } from "../primitives/button";
import { StationPicker } from "./station-picker";

export interface SearchFormProps {
  from?: string;
  to?: string;
  date: string;
  minDate: string;
  maxDate: string;
  cls?: ClassCode | "";
}

const CLASS_OPTIONS: { value: ClassCode | ""; label: string }[] = [
  { value: "", label: "All classes" },
  { value: "1A", label: "First AC (1A)" },
  { value: "2A", label: "AC 2 Tier (2A)" },
  { value: "3A", label: "AC 3 Tier (3A)" },
  { value: "3E", label: "AC 3 Economy (3E)" },
  { value: "SL", label: "Sleeper (SL)" },
  { value: "CC", label: "AC Chair Car (CC)" },
  { value: "EC", label: "Executive Chair (EC)" },
  { value: "2S", label: "Second Sitting (2S)" },
];

// A plain GET form: it works without JavaScript; JavaScript adds suggestions and swap.
export function SearchForm(props: SearchFormProps): Node {
  const from = state(props.from ?? "");
  const to = state(props.to ?? "");

  function swap(): void {
    batch(() => {
      const previous = from.peek();
      from.value = to.peek();
      to.value = previous;
    });
  }

  return (
    <form action="/search" method="get" className="grid gap-4">
      <div className="grid items-end gap-3 md:grid-cols-[1fr_auto_1fr]">
        <StationPicker
          id="from"
          name="from"
          label="From"
          value={from}
          onChange={(text) => (from.value = text)}
        />
        <Button
          variant="secondary"
          size="md"
          className="size-11 justify-self-center px-0"
          aria-label="Swap stations"
          onClick={swap}
        >
          <ArrowUpDown className="size-5 md:rotate-90" />
        </Button>
        <StationPicker
          id="to"
          name="to"
          label="To"
          value={to}
          onChange={(text) => (to.value = text)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="grid gap-1">
          <Label for="date">Journey date</Label>
          <input
            id="date"
            name="date"
            type="date"
            required
            value={props.date}
            min={props.minDate}
            max={props.maxDate}
            className={inputClass}
          />
        </div>
        <div className="grid gap-1">
          <Label for="cls">Class</Label>
          <select id="cls" name="cls" className={inputClass}>
            {CLASS_OPTIONS.map((option) => (
              <option
                value={option.value}
                selected={option.value === (props.cls ?? "") || undefined}
              >
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" size="lg" className="w-full sm:w-auto">
          Search trains
        </Button>
      </div>
    </form>
  ) as Node;
}
