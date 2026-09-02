import { compute, Show, state } from "@fast/core";

import { post, RequestFailed } from "../_ui/api";
import { viewer } from "../_ui/session";

export const title = "Admin · Riffline";

type Role = "member" | "moderator" | "admin";

/**
 * Role and ban administration.
 *
 * The page hides itself from non-admins, but that is presentation only: the
 * routes behind every button re-check the actor's role, the target's role and
 * the last-admin rule. Hiding a control is never the authorisation.
 */
export default function AdminPage() {
  const handle = state("");
  const role = state<Role>("moderator");
  const message = state<string | null>(null);
  const error = state<string | null>(null);

  async function run(action: () => Promise<string>): Promise<void> {
    message.value = null;
    error.value = null;
    try {
      message.value = await action();
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "That did not work.";
    }
  }

  const assign = () =>
    run(async () => {
      const result = await post<{ user: { handle: string; role: Role } }>("/api/admin/role", {
        handle: handle.value,
        role: role.value,
      });
      return `@${result.user.handle} is now a ${result.user.role}.`;
    });

  const setBan = (banned: boolean) => () =>
    run(async () => {
      const result = await post<{ handle: string; banned: boolean }>("/api/admin/ban", {
        handle: handle.value,
        banned,
      });
      return result.banned ? `@${result.handle} is suspended.` : `@${result.handle} is reinstated.`;
    });

  return (
    <div>
      <h1 className="page-title">Admin</h1>
      <p className="page-sub">Roles and suspensions.</p>

      <Show
        when={compute(() => viewer.user?.role === "admin" || viewer.user?.role === "moderator")}
        fallback={
          (
            <p className="empty" data-testid="admin-denied">
              You do not have access to this page.
            </p>
          ) as Node
        }
      >
        <div className="card">
          <Show when={compute(() => message.value !== null)}>
            <p className="notice notice-ok" data-testid="admin-message">
              {compute(() => message.value ?? "")}
            </p>
          </Show>
          <Show when={compute(() => error.value !== null)}>
            <p className="notice notice-error" data-testid="admin-error">
              {compute(() => error.value ?? "")}
            </p>
          </Show>

          <div className="field">
            <label htmlFor="target">Handle</label>
            <input
              id="target"
              data-testid="admin-handle"
              placeholder="alice"
              value={handle}
              onInput={(e: InputEvent) => {
                handle.value = (e.target as HTMLInputElement).value;
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="role">Role</label>
            <select
              id="role"
              data-testid="admin-role"
              onChange={(e: Event) => {
                role.value = (e.target as HTMLSelectElement).value as Role;
              }}
            >
              <option value="moderator">moderator</option>
              <option value="member">member</option>
              <option value="admin">admin</option>
            </select>
          </div>

          <div className="riff-actions">
            <Show when={compute(() => viewer.user?.role === "admin")}>
              <button type="button" className="btn" data-testid="admin-assign" onClick={assign}>
                Assign role
              </button>
            </Show>
            <button
              type="button"
              className="btn btn-quiet"
              data-testid="admin-ban"
              onClick={setBan(true)}
            >
              Suspend
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              data-testid="admin-unban"
              onClick={setBan(false)}
            >
              Reinstate
            </button>
          </div>
        </div>
      </Show>
    </div>
  );
}
