import { error, type LoaderArgs, type PageProps, Show } from "@fast/core";
import { CSRF_FIELD, csrfToken, route } from "@fast/core/server";
import { z } from "zod";

import { decide, simIntent } from "../../server/adapters/payments/simulated.server";
import { formatRupees } from "../../ui/format";

export const title = "SimPay checkout";

interface GatewayData {
  intent: string;
  reference: string;
  amount: number;
  status: string;
  csrf: string;
}

export function loader({ params }: LoaderArgs<"/gateway/[intent]">): GatewayData {
  const record = simIntent(params.intent);
  if (record === null) throw error(404, "No such payment");
  return { ...record, csrf: csrfToken() };
}

// The checkout's buttons post here (export-based routing: one URL, a page and a handler), so
// they work before the page's script loads, or with none at all.
export const POST = route(
  {
    params: z.object({ intent: z.string().regex(/^pi_[a-z0-9]{20}$/) }),
    body: z.object({ outcome: z.enum(["succeeded", "failed"]) }),
  },
  async ({ params, body, request }) => {
    const record = simIntent(params.intent);
    if (record === null) throw error(404, "No such payment");
    await decide(params.intent, body.outcome, new URL(request.url).origin);
    // A trip's payment carries the trip id; a single booking's, its PNR.
    const next = record.reference.startsWith("trip_")
      ? `/trips/${record.reference}`
      : `/bookings/${record.reference}`;
    return Response.redirect(new URL(next, request.url), 303);
  },
);

// The simulated provider's own checkout page: deliberately not rail-connect's look, because a
// real gateway's page is someone else's site.
export default function Gateway({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="flex min-h-screen items-start justify-center bg-[#eef2f6] px-4 py-12 font-sans text-[#1f2937]">
      <div className="grid w-full max-w-sm gap-5 rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <span className="text-lg font-black tracking-tight text-[#4338ca]">SimPay</span>
          <span className="rounded bg-[#fef3c7] px-2 py-0.5 text-xs font-semibold text-[#92400e]">
            TEST MODE
          </span>
        </div>
        <div className="grid gap-1">
          <span className="text-sm text-[#6b7280]">Paying rail-connect</span>
          <span className="tabular text-4xl font-bold">{formatRupees(data.amount)}</span>
          <span className="text-xs text-[#6b7280]">Reference {data.reference}</span>
        </div>
        <Show
          when={data.status === "open"}
          fallback={<p className="text-sm">This payment is already {data.status}.</p>}
        >
          <div className="grid gap-2">
            <form method="post" action={`/gateway/${data.intent}`}>
              <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
              <input type="hidden" name="outcome" value="succeeded" />
              <button
                type="submit"
                className="h-12 w-full rounded-xl bg-[#4338ca] font-semibold text-white"
              >
                Pay {formatRupees(data.amount)}
              </button>
            </form>
            <form method="post" action={`/gateway/${data.intent}`}>
              <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
              <input type="hidden" name="outcome" value="failed" />
              <button
                type="submit"
                className="h-11 w-full rounded-xl border border-[#d1d5db] font-semibold"
              >
                Decline payment
              </button>
            </form>
          </div>
        </Show>
        <p className="text-xs text-[#6b7280]">
          No money moves. This gateway exists to exercise rail-connect's payment flow, including
          late and duplicate webhooks.
        </p>
      </div>
    </div>
  );
}
