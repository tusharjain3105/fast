import type { LayoutProps } from "@fast/core";

import { appConfig } from "../../configs/app.config";
import { AccountMenu } from "../../ui/rail/account-menu";
import { ThemeToggle } from "../../ui/rail/theme-toggle";

export default function AppLayout({ children }: LayoutProps): Node {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-primary text-primary-ink">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-6 px-4">
          <a href="/" className="font-display text-xl font-bold tracking-wide">
            rail<span className="text-accent">·</span>connect
          </a>
          <nav aria-label="Main" className="hidden gap-5 text-sm md:flex">
            {appConfig.nav.main.map((item) => (
              <a
                href={item.href}
                className="opacity-85 hover:opacity-100"
                activeClass="font-semibold opacity-100"
              >
                {item.label}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <AccountMenu />
            <ThemeToggle />
          </div>
        </div>
        <nav
          aria-label="Main mobile"
          className="flex gap-4 overflow-x-auto px-4 pb-2 text-sm md:hidden"
        >
          {appConfig.nav.main.map((item) => (
            <a href={item.href} className="whitespace-nowrap opacity-85">
              {item.label}
            </a>
          ))}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap gap-4 px-4 py-6 text-sm text-muted">
          <span>Timetable: 2016 open-data snapshot. Bookings and payments are simulated.</span>
          {appConfig.nav.footer.map((item) => (
            <a href={item.href} className="hover:text-ink">
              {item.label}
            </a>
          ))}
        </div>
      </footer>
    </div>
  );
}
