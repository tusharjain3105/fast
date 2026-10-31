import { compute, For, Show, state } from "@fast/core";

import { suggest } from "../../server/stations.server";
import { cx } from "../cx";
import { inputClass, Label } from "../primitives";

interface Suggestion {
  code: string;
  name: string;
}

export interface StationPickerProps {
  id: string;
  name: string;
  label: string;
  placeholder?: string;
  /** The field's text; the parent owns it so it can swap two pickers. */
  value: JSX.MaybeReactive<string>;
  onChange: (text: string) => void;
}

// A WAI-ARIA combobox. The submitted value is the field's text ("NDLS · New Delhi", or what
// was typed with JavaScript off); the search loader reads the leading code or looks it up.
export function StationPicker(props: StationPickerProps): Node {
  const results = state<Suggestion[]>([]);
  const open = state(false);
  const active = state(-1);
  const listId = `${props.id}-list`;
  let latest = 0;

  async function search(query: string): Promise<void> {
    const ticket = ++latest;
    const trimmed = query.trim();
    const found = trimmed.length < 2 || trimmed.includes("·") ? [] : await suggest(trimmed);
    if (ticket !== latest) return;
    results.value = found;
    active.value = -1;
    open.value = found.length > 0;
  }

  function choose(station: Suggestion): void {
    props.onChange(`${station.code} · ${station.name}`);
    open.value = false;
    latest++;
  }

  function onKeyDown(event: KeyboardEvent): void {
    const count = results.peek().length;
    if (event.key === "ArrowDown" && count > 0) {
      event.preventDefault();
      open.value = true;
      active.value = (active.peek() + 1) % count;
    } else if (event.key === "ArrowUp" && count > 0) {
      event.preventDefault();
      active.value = (active.peek() - 1 + count) % count;
    } else if (event.key === "Enter" && open.peek() && active.peek() >= 0) {
      event.preventDefault();
      const picked = results.peek()[active.peek()];
      if (picked !== undefined) choose(picked);
    } else if (event.key === "Escape") {
      open.value = false;
    }
  }

  return (
    <div className="relative grid gap-1" onClickOutside={() => (open.value = false)}>
      <Label for={props.id}>{props.label}</Label>
      <input
        id={props.id}
        name={props.name}
        role="combobox"
        autocomplete="off"
        spellcheck={false}
        required
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded={compute(() => (open.value ? "true" : "false"))}
        aria-activedescendant={compute(() =>
          active.value >= 0 ? `${listId}-${active.value}` : "",
        )}
        placeholder={props.placeholder ?? "Station name or code"}
        className={cx(
          inputClass,
          "font-display text-lg font-semibold tracking-wide placeholder:font-body placeholder:text-base placeholder:font-normal placeholder:tracking-normal",
        )}
        // A state passed as a prop arrives read-only (docs/gaps.md): the parent owns the text.
        value={props.value}
        onInput={(_event: Event, el: HTMLInputElement) => props.onChange(el.value)}
        onDebouncedChange={(value: string) => void search(value)}
        onKeyDown={onKeyDown}
      />
      <Show when={open}>
        <ul
          id={listId}
          role="listbox"
          aria-label={`${props.label} suggestions`}
          className="absolute top-full z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-surface py-1 shadow-lg"
        >
          <For each={results}>
            {(station: Suggestion, index: number) => (
              <li
                key={station.code}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={compute(() => (active.value === index ? "true" : "false"))}
                className={compute(() =>
                  cx(
                    "flex cursor-pointer items-baseline gap-3 px-3 py-2",
                    active.value === index ? "bg-sunken" : "hover:bg-sunken",
                  ),
                )}
                onMouseDown={(event: MouseEvent) => {
                  event.preventDefault();
                  choose(station);
                }}
              >
                <span className="w-14 font-display text-base font-semibold">{station.code}</span>
                <span className="text-sm text-muted">{station.name}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  ) as Node;
}
