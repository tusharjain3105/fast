import { compute, preference } from "@fast/core";
import Moon from "~icons/lucide/moon";
import Sun from "~icons/lucide/sun";

export function ThemeToggle(): Node {
  const theme = preference("theme");
  const isDark = compute(() => theme.applied === "dark");
  return (
    <button
      type="button"
      className="inline-flex size-10 items-center justify-center rounded-lg text-primary-ink hover:bg-white/10"
      aria-label={compute(() => (isDark.value ? "Switch to light theme" : "Switch to dark theme"))}
      onClick={() => {
        theme.value = isDark.value ? "light" : "dark";
      }}
    >
      {/* Both icons ship; CSS on html[data-theme] picks one, so a cached page never shows the wrong one. */}
      <Sun className="theme-dark-only size-5" />
      <Moon className="theme-light-only size-5" />
    </button>
  ) as Node;
}
