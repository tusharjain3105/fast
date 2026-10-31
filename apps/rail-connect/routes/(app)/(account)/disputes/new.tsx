import {
  compute,
  error,
  form,
  isValidationError,
  type LoaderArgs,
  navigate,
  type PageProps,
} from "@fast/core";

import { DISPUTE_CATEGORIES, type DisputeCategory } from "../../../../configs/disputes.config";
import { currentUser } from "../../../../server/auth/session.server";
import { raiseCheck, raiseDispute } from "../../../../server/disputes.server";
import { Card, inputClass, Label } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";

export const title = "Raise a dispute";

export function loader({ query }: LoaderArgs<"/disputes/new">): { pnr: string } {
  const user = currentUser();
  const pnr = query.pnr ?? "";
  if (user === null || !/^\d{10}$/.test(pnr)) throw error(404, "No such booking");
  const check = raiseCheck(user.id, pnr);
  if (!check.ok) throw error(409, check.reason);
  return { pnr };
}

const CATEGORIES = Object.entries(DISPUTE_CATEGORIES) as [DisputeCategory, string][];

export default function NewDispute({ data }: PageProps<typeof loader>): Node {
  const raise = form({
    fields: {
      category: {
        value: "",
        validate: (value: string) => (value === "" ? "Choose what went wrong." : null),
      },
      text: {
        value: "",
        validate: (value: string) =>
          value.trim().length >= 10 ? null : "Tell us what happened, in a sentence or two.",
      },
    },
    validateOn: "blur",
    async onSubmit(values) {
      try {
        const { id } = await raiseDispute({
          pnr: data.pnr,
          category: values.category as DisputeCategory,
          text: String(values.text),
        });
        navigate(`/disputes/${id}`);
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

  return (
    <div className="grid max-w-2xl gap-4">
      <h1 className="font-display text-3xl font-bold">Raise a dispute</h1>
      <p className="text-muted">
        About PNR <span className="font-mono">{data.pnr}</span>. An operator of the train's zone
        replies within 24 hours, or the dispute goes to an admin.
      </p>
      <Card className="p-4">
        <form
          className="grid gap-4"
          onSubmit={(event: Event) => {
            event.preventDefault();
            void raise.submit();
          }}
        >
          <div className="grid gap-1">
            <Label for="category">What went wrong</Label>
            <select
              id="category"
              className={inputClass}
              bind:value={raise.category}
              onBlur={() => (raise.category.touched = true)}
            >
              <option value="">Choose one</option>
              {CATEGORIES.map(([value, label]) => (
                <option value={value}>{label}</option>
              ))}
            </select>
            <p className="min-h-4 text-xs text-wl">{compute(() => raise.category.error ?? "")}</p>
          </div>
          <div className="grid gap-1">
            <Label for="text">What happened</Label>
            <textarea
              id="text"
              rows={5}
              className={inputClass}
              bind:value={raise.text}
              onBlur={() => (raise.text.touched = true)}
            />
            <p className="min-h-4 text-xs text-wl">{compute(() => raise.text.error ?? "")}</p>
          </div>
          <p className="text-sm text-wl" role="alert">
            {compute(() => (raise.submitError instanceof Error ? raise.submitError.message : ""))}
          </p>
          <Button type="submit" className="w-fit" disabled={compute(() => raise.submitting)}>
            Raise dispute
          </Button>
        </form>
      </Card>
    </div>
  );
}
