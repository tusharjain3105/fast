import { Show } from "@fast/core";
import Loader2 from "~icons/lucide/loader-2";

import { login } from "../../flows/login.flow";
import { ArrowRightIcon } from "../ui";

export default function LoginPage() {
  const loginFlow = login.use();

  return (
    <form class="space-y-4" action={loginFlow.event("submit")}>
      <div class="space-y-1.5">
        <label for="email" class="block text-xs font-medium text-zinc-700 pl-1">
          Email address
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autocomplete="email"
          placeholder="ada@journal.dev"
          class="w-full rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-500/10 transition-all"
        />
        <Show when={() => loginFlow.errors.email}>
          <p class="text-xs text-red-600 pl-1">{loginFlow.errors.email}</p>
        </Show>
      </div>

      <div class="space-y-1.5">
        <div class="flex items-center justify-between px-1">
          <label for="password" class="block text-xs font-medium text-zinc-700">
            Password
          </label>
          <a
            href="/forgot-password"
            class="text-xs font-medium text-sky-600 hover:text-sky-700 transition-colors"
          >
            Forgot password?
          </a>
        </div>
        <input
          id="password"
          name="password"
          type="password"
          required
          autocomplete="current-password"
          placeholder="••••••••"
          class="w-full rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-500/10 transition-all"
        />
      </div>

      <button
        type="submit"
        class="group mt-2 w-full inline-flex items-center justify-center gap-2 rounded-full bg-zinc-950 px-6 py-3 text-sm font-medium text-white shadow-lg shadow-zinc-950/15 hover:bg-sky-600 hover:shadow-sky-500/25 active:scale-[0.98] transition-all duration-200 cursor-pointer"
      >
        <Show
          when={loginFlow.isPending("submit")}
          fallback={
            <>
              Sign In{" "}
              <ArrowRightIcon class="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </>
          }
        >
          <Loader2 class="animate-spin" />
        </Show>
      </button>
    </form>
  );
}
