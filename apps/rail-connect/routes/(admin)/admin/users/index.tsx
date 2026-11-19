import { compute, For, type LoaderArgs, type PageProps, searchParam, state } from "@fast/core";

import { requireAdmin } from "../../../../server/admin/access.server";
import { findUsers, setRole, type UserRow, zones } from "../../../../server/admin/manage.server";
import { Card, inputClass, Label } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";

export const title = "Users and roles";

export function loader({ query }: LoaderArgs<"/admin/users">): {
  users: UserRow[];
  zones: string[];
  me: number;
} {
  const admin = requireAdmin();
  return { users: findUsers(query.q ?? ""), zones: zones(), me: admin.id };
}

const ROLES = ["passenger", "operator", "admin"] as const;

function UserLine({ user, me }: { user: UserRow; me: number }): Node {
  const role = state<string>(user.role);
  const zone = state(user.zone ?? "");
  const note = state("");
  const busy = state(false);
  async function save(): Promise<void> {
    busy.value = true;
    try {
      const result = await setRole({
        id: user.id,
        role: role.value as (typeof ROLES)[number],
        zone: zone.value === "" ? null : zone.value,
      });
      zone.value = result.zone ?? "";
      note.value = "Saved";
    } catch (cause) {
      note.value = cause instanceof Error ? cause.message : "Not saved.";
    } finally {
      busy.value = false;
    }
  }
  return (
    <Card
      className="grid gap-3 p-4 sm:grid-cols-[1fr_9rem_6rem_auto] sm:items-end"
      data-testid="user-row"
    >
      <div className="grid">
        <span className="font-semibold">{user.name}</span>
        <span className="font-mono text-sm text-muted">{user.mobile}</span>
      </div>
      <div className="grid gap-1">
        <Label for={`role-${user.id}`}>Role</Label>
        <select
          id={`role-${user.id}`}
          className={inputClass}
          bind:value={role}
          disabled={user.id === me}
        >
          {ROLES.map((value) => (
            <option value={value}>{value}</option>
          ))}
        </select>
      </div>
      <div className="grid gap-1">
        <Label for={`zone-${user.id}`}>Zone</Label>
        <input
          id={`zone-${user.id}`}
          list="zones"
          className={inputClass}
          bind:value={zone}
          disabled={compute(() => role.value !== "operator")}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={compute(() => busy.value || user.id === me)}
          onClick={() => void save()}
        >
          Save
        </Button>
        <span className="text-sm text-muted" role="status">
          {note}
        </span>
      </div>
    </Card>
  ) as Node;
}

export default function Users({ data }: PageProps<typeof loader>): Node {
  const q = searchParam("q", { default: "", reload: true, debounce: 300 });
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Users and roles</h1>
      <div className="grid gap-1 sm:max-w-sm">
        <Label for="q">Find by mobile, name or email</Label>
        <input id="q" type="search" className={inputClass} bind:value={q} />
      </div>
      <datalist id="zones">
        {data.zones.map((zone) => (
          <option value={zone} />
        ))}
      </datalist>
      <For each={data.users}>
        {(user: UserRow) => <UserLine key={String(user.id)} user={user} me={data.me} />}
      </For>
      <p className="text-sm text-muted">
        Operators see the bookings, runs and disputes of their zone's trains. A change applies on
        the person's next request and is written to the audit log.
      </p>
    </div>
  );
}
