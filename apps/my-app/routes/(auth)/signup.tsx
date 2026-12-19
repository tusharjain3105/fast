import { Show } from "@fast/core";
import Loader2 from "~icons/lucide/loader-2";

import { register } from "../../flows/register.flow";
import { ArrowRightIcon } from "../ui";

export default function RegisterPage() {
  const flow = register.use();

  return (
    <form class="space-y-4" action={flow.event("submit")}>
      <div class="space-y-1.5">
        <label for="name" class="block text-xs font-medium text-zinc-700 pl-1">
          Full name
        </label>
        <input
          id="name"
          name="name"
          type="text"
          required
          placeholder="Ada Lovelace"
          class="w-full rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-500/10 transition-all"
        />
        <Show when={() => flow.errors.name}>
          <p class="text-xs text-red-600 pl-1">{flow.errors.name}</p>
        </Show>
      </div>

      <div class="space-y-1.5">
        <label for="email" class="block text-xs font-medium text-zinc-700 pl-1">
          Email address
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          placeholder="ada@journal.dev"
          class="w-full rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-500/10 transition-all"
        />
        <Show when={() => flow.errors.email}>
          <p class="text-xs text-red-600 pl-1">{flow.errors.email}</p>
        </Show>
      </div>

      <div class="space-y-1.5">
        <label for="password" class="block text-xs font-medium text-zinc-700 pl-1">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength="8"
          placeholder="Minimum 8 characters"
          class="w-full rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-500/10 transition-all"
        />
        <Show when={() => flow.errors.password}>
          <p class="text-xs text-red-600 pl-1">{flow.errors.password}</p>
        </Show>
      </div>

      <Show when={flow.state === "otp"}>
        <div class="space-y-1.5">
          <label for="name" class="block text-xs font-medium text-zinc-700 pl-1">
            OTP
          </label>
          <input
            id="otp"
            name="otp"
            type="text"
            required
            placeholder="******"
            class="w-full rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-500/10 transition-all"
          />
          <Show when={() => flow.errors.otp}>
            <p class="text-xs text-red-600 pl-1">{flow.errors.otp}</p>
          </Show>
        </div>
      </Show>

      <button
        type="submit"
        class="group mt-2 w-full inline-flex items-center justify-center gap-2 rounded-full bg-zinc-950 px-6 py-3 text-sm font-medium text-white shadow-lg shadow-zinc-950/15 hover:bg-sky-600 hover:shadow-sky-500/25 active:scale-[0.98] transition-all duration-200 cursor-pointer"
      >
        <Show
          when={flow.isPending("submit")}
          fallback={
            <>
              Create account{" "}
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
