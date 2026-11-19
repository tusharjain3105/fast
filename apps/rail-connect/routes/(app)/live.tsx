import type { LoaderArgs, PageProps } from "@fast/core";
import { redirectResponse } from "@fast/core/server";

import { parseDay, todayInIndia } from "../../server/domain/dates";
import { defaultRunDate } from "../../server/domain/running";
import { trainByNumber } from "../../server/repo/trains.server";
import { Card, inputClass, Label } from "../../ui/primitives";
import { Button } from "../../ui/primitives/button";

export const title = "Running status";

const POPULAR = [
  { number: "12951", name: "Mumbai Rajdhani" },
  { number: "12302", name: "Howrah Rajdhani" },
  { number: "12002", name: "Bhopal Shatabdi" },
  { number: "12627", name: "Karnataka Express" },
];

// A plain GET form, so it works without JavaScript: /live?train=12951 lands on the live page.
export function loader({
  query,
}: LoaderArgs<"/live">): Response | { error: string | null; today: string } {
  const today = todayInIndia();
  const number = (query.train ?? "").replace(/\D/g, "");
  if (number === "") return { error: null, today };
  const train = trainByNumber(number);
  if (train === null) return { error: `No train numbered ${number}.`, today };
  const date =
    query.date !== undefined && query.date !== "" && parseDay(query.date) !== null
      ? query.date
      : defaultRunDate({
          train: train.number,
          type: train.type,
          stops: train.stops,
          now: Date.now(),
        });
  return redirectResponse(`/trains/${number}/live?date=${date}`);
}

export default function Live({ data }: PageProps<typeof loader>): Node {
  const state = data as { error: string | null; today: string };
  return (
    <div className="mx-auto grid max-w-md gap-4">
      <h1 className="font-display text-3xl font-bold">Running status</h1>
      <Card className="p-4">
        <form method="get" action="/live" className="grid gap-2">
          <Label for="train">Train number</Label>
          <input
            id="train"
            name="train"
            inputmode="numeric"
            maxlength={5}
            required
            className={`${inputClass} tabular font-mono text-xl`}
          />
          <Label for="date">Journey date (from the train's origin)</Label>
          <input id="date" name="date" type="date" value={state.today} className={inputClass} />
          {state.error === null ? null : (
            <p role="alert" className="text-sm text-wl">
              {state.error}
            </p>
          )}
          <Button type="submit" size="lg">
            Show running status
          </Button>
        </form>
      </Card>
      <ul className="grid gap-2 text-sm">
        {POPULAR.map((train) => (
          <li>
            <a
              href={`/trains/${train.number}/live`}
              className="flex justify-between rounded-lg border border-line bg-surface px-4 py-2 hover:border-action"
            >
              <span className="font-mono">{train.number}</span>
              <span className="text-muted">{train.name}</span>
            </a>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        Running status is simulated: Indian Railways publishes no feed for it.
      </p>
    </div>
  );
}
