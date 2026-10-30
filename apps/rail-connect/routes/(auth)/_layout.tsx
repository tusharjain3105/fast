import type { LayoutProps } from "@fast/core";

import { ThemeToggle } from "../../ui/rail/theme-toggle";

export default function AuthLayout({ children }: LayoutProps): Node {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="bg-primary text-primary-ink">
        <div className="mx-auto flex h-14 w-full max-w-md items-center px-4">
          <a href="/" className="font-display text-xl font-bold tracking-wide">
            rail<span className="text-accent">·</span>connect
          </a>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">{children}</main>
    </div>
  );
}
