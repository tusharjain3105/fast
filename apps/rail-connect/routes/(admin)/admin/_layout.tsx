import { compute, type LayoutProps, Show, state } from "@fast/core";

import { whoAmI } from "../../../server/me.server";
import { ThemeToggle } from "../../../ui/rail/theme-toggle";

const STAFF_LINKS = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/bookings", label: "Bookings" },
  { href: "/admin/runs", label: "Runs" },
  { href: "/admin/disputes", label: "Disputes" },
];
const ADMIN_LINKS = [
  { href: "/admin/refunds", label: "Refunds" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/outbox", label: "Outbox" },
  { href: "/admin/audit", label: "Audit log" },
];

export const titleTemplate = "%s | rail-connect console";

export default function ConsoleLayout({ children }: LayoutProps): Node {
  // Admin-only links appear once the role is known; the pages refuse operators either way.
  const role = state<string | null>(null);
  return (
    <div
      className="flex min-h-screen flex-col"
      onMount={() => void whoAmI().then((me) => (role.value = me?.role ?? null))}
    >
      <header className="bg-primary text-primary-ink">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-6 px-4">
          <a href="/" className="font-display text-xl font-bold tracking-wide">
            rail<span className="text-accent">·</span>connect{" "}
            <span className="text-sm font-normal opacity-75">console</span>
          </a>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </div>
        <nav
          aria-label="Console"
          className="mx-auto flex w-full max-w-6xl gap-4 overflow-x-auto px-4 pb-2 text-sm"
        >
          {STAFF_LINKS.map((link) => (
            <a
              href={link.href}
              className="whitespace-nowrap opacity-85 hover:opacity-100"
              activeClass="font-semibold opacity-100"
            >
              {link.label}
            </a>
          ))}
          <Show when={compute(() => role.value === "admin")}>
            {ADMIN_LINKS.map((link) => (
              <a
                href={link.href}
                className="whitespace-nowrap opacity-85 hover:opacity-100"
                activeClass="font-semibold opacity-100"
              >
                {link.label}
              </a>
            ))}
          </Show>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
