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
      {compute(() => (isDark.value ? <Sun className="size-5" /> : <Moon className="size-5" />))}
    </button>
  ) as Node;
}
