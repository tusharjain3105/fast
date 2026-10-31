import { compute, Show, state } from "@fast/core";
import ChevronDown from "~icons/lucide/chevron-down";
import User from "~icons/lucide/user";

import { whoAmI } from "../../server/me.server";

interface Me {
  name: string;
  role: "passenger" | "operator" | "admin";
}

// Rendered signed-out on every page (pages stay cacheable); the signed-in state arrives
// after hydration from whoAmI().
export function AccountMenu(): Node {
  const me = state<Me | null>(null);
  const open = state(false);

  async function signOut(): Promise<void> {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    window.location.assign("/");
  }

  return (
    <div
      className="relative"
      onMount={() => {
        void whoAmI().then((value) => (me.value = value));
      }}
      onClickOutside={() => (open.value = false)}
    >
      <Show
        when={compute(() => me.value !== null)}
        fallback={
          <a href="/login" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-white/10">
            Sign in
          </a>
        }
      >
        <button
          type="button"
          className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold hover:bg-white/10"
          aria-haspopup="menu"
          aria-expanded={compute(() => (open.value ? "true" : "false"))}
          onClick={() => (open.value = !open.peek())}
        >
          <User className="size-4" />
          {compute(() => me.value?.name.split(" ")[0] ?? "")}
          <ChevronDown className="size-4" />
        </button>
        <Show when={open}>
          <div
            role="menu"
            className="absolute right-0 top-full z-30 mt-1 grid w-48 rounded-lg border border-line bg-surface py-1 text-sm text-ink shadow-lg"
          >
            <a role="menuitem" href="/bookings" className="px-3 py-2 hover:bg-sunken">
              My bookings
            </a>
            <a role="menuitem" href="/disputes" className="px-3 py-2 hover:bg-sunken">
              My disputes
            </a>
            <Show when={compute(() => me.value?.role !== "passenger")}>
              <a role="menuitem" href="/admin" className="px-3 py-2 hover:bg-sunken">
                Operations console
              </a>
            </Show>
            <button
              type="button"
              role="menuitem"
              className="px-3 py-2 text-left hover:bg-sunken"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </div>
        </Show>
      </Show>
    </div>
  ) as Node;
}
