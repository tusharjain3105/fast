import type { LoaderArgs } from "@fast/core";
import { redirectResponse } from "@fast/core/server";

import { Card, inputClass, Label } from "../../../ui/primitives";
import { Button } from "../../../ui/primitives/button";

export const title = "PNR status";

// The form is a plain GET, so it works without JavaScript: /pnr?pnr=... lands on /pnr/<pnr>.
export function loader({ query }: LoaderArgs<"/pnr">): Response | Record<string, never> {
  const pnr = (query.pnr ?? "").replace(/\D/g, "");
  if (pnr.length === 10) return redirectResponse(`/pnr/${pnr}`);
  return {};
}

export default function PnrLookup(): Node {
  return (
    <div className="mx-auto grid max-w-md gap-4">
      <h1 className="font-display text-3xl font-bold">PNR status</h1>
      <Card className="p-4">
        <form method="get" action="/pnr" className="grid gap-2">
          <Label for="pnr">PNR number</Label>
          <input
            id="pnr"
            name="pnr"
            inputmode="numeric"
            maxlength={10}
            required
            pattern="\d{10}"
            className={`${inputClass} tabular font-mono text-xl tracking-widest`}
          />
          <Button type="submit" size="lg">
            Check status
          </Button>
        </form>
      </Card>
      <p className="text-sm text-muted">
        The 10-digit number on your ticket. Anyone with it sees the journey and seat status, never
        names.
      </p>
    </div>
  );
}
