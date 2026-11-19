import { type LoaderArgs, type PageProps, searchParam } from "@fast/core";

import { requireAdmin } from "../../../server/admin/access.server";
import { auditLog, type AuditRow } from "../../../server/admin/manage.server";
import { formatInstant } from "../../../ui/format";
import { Card, inputClass, Label } from "../../../ui/primitives";

export const title = "Audit log";

const ENTITIES = ["", "run", "refund", "dispute", "user"] as const;

export function loader({ query }: LoaderArgs<"/admin/audit">): { rows: AuditRow[] } {
  requireAdmin();
  const entity = ENTITIES.includes(query.entity as (typeof ENTITIES)[number]) ? query.entity : "";
  return { rows: auditLog(entity ?? "") };
}

export default function Audit({ data }: PageProps<typeof loader>): Node {
  const entity = searchParam("entity", {
    ...searchParam.oneOf(ENTITIES),
    default: "",
    reload: true,
  });
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Audit log</h1>
      <div className="grid gap-1 sm:max-w-xs">
        <Label for="entity">Show</Label>
        <select id="entity" className={inputClass} bind:value={entity}>
          {ENTITIES.map((value) => (
            <option value={value}>{value === "" ? "Everything" : value}</option>
          ))}
        </select>
      </div>
      {data.rows.length === 0 ? <p className="text-muted">Nothing recorded.</p> : null}
      <Card className={data.rows.length === 0 ? "hidden" : "overflow-x-auto"}>
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="bg-sunken text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">When</th>
              <th className="px-3 py-2">Who</th>
              <th className="px-3 py-2">Action</th>
              <th className="px-3 py-2">On</th>
              <th className="px-3 py-2">Before</th>
              <th className="px-3 py-2">After</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.rows.map((row) => (
              <tr data-testid="audit-row">
                <td className="whitespace-nowrap px-3 py-2">{formatInstant(row.at)}</td>
                <td className="px-3 py-2">{row.actorName ?? "unknown"}</td>
                <td className="px-3 py-2 font-mono">{row.action}</td>
                <td className="px-3 py-2 font-mono">
                  {row.entity} {row.entityId}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-muted">{row.before ?? ""}</td>
                <td className="px-3 py-2 font-mono text-xs">{row.after ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
