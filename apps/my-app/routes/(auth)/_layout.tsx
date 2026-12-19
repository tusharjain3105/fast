import { compute, LayoutProps, Show, url } from "@fast/core";

import { AmbientSplashes } from "../ui/ambient-splashes";

interface AuthCopy {
  title: string;
  subtitle: string;
  switchAuthPrompt: string;
  switchAuthAction: {
    label: string;
    href: "/login" | "/signup";
  };
  termsDisclaimer?: string;
}

const loginCopy: AuthCopy = {
  title: "Welcome back",
  subtitle: "Sign in to continue reading and managing your saved essays.",
  switchAuthPrompt: "Don't have an account?",
  switchAuthAction: {
    label: "Get started",
    href: "/signup",
  },
};

const registerCopy: AuthCopy = {
  title: "Create your account",
  subtitle: "Save essays, follow topics, and join the quiet conversation.",
  switchAuthPrompt: "Already have an account?",
  switchAuthAction: {
    label: "Sign in",
    href: "/login",
  },
  termsDisclaimer:
    "By signing up, you agree to our <a href='/terms'>Terms</a> and <a href='/privacy'>Privacy Policy</a>.",
};

export default function AuthLayout(props: LayoutProps) {
  const copy = compute(() => (url.pathname === "/login" ? loginCopy : registerCopy));

  return (
    <section class="relative min-h-screen flex items-center justify-center bg-white px-6 py-28 overflow-hidden">
      <AmbientSplashes variant="sky" />

      {/* Subtle architectural dot grid */}
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] bg-size-[28px_28px] opacity-35 mask-[radial-gradient(ellipse_at_center,black_35%,transparent_75%)]"
      />

      <div class="relative z-10 w-full max-w-md">
        <div class="rounded-3xl bg-white/80 backdrop-blur-xl border border-sky-100/90 shadow-[0_20px_60px_-15px_rgba(14,165,233,0.16)] ring-1 ring-zinc-950/5 p-8 sm:p-10">
          <>
            {/* Brand & Heading */}
            <div class="text-center space-y-3 mb-8">
              <a
                href="/"
                class="inline-flex items-center gap-2 rounded-full border border-sky-100 bg-sky-50/70 px-3 py-1 text-xs font-semibold tracking-tight text-zinc-950"
              >
                <span class="h-2 w-2 rounded-full bg-sky-500 shadow-[0_0_8px_rgba(14,165,233,0.7)]" />
                <span>Journal</span>
              </a>

              <h1 class="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950">
                {copy.value.title}
              </h1>
              <p class="text-sm text-zinc-500">{copy.value.subtitle}</p>
            </div>

            {/* OAuth Quick Action */}
            <button
              type="button"
              class="w-full flex items-center justify-center gap-2.5 rounded-2xl border border-zinc-200/90 bg-white/90 px-4 py-2.5 text-sm font-medium text-zinc-700 hover:border-sky-200 hover:bg-sky-50/40 hover:text-zinc-950 active:scale-[0.99] transition-all duration-200 cursor-pointer"
            >
              <svg class="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              Continue with Google
            </button>

            {/* Divider */}
            <div class="relative my-6 flex items-center">
              <div class="grow border-t border-zinc-200/80" />
              <span class="mx-3 text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                or with email
              </span>
              <div class="grow border-t border-zinc-200/80" />
            </div>

            {/* Sign In Form */}
            {props.children}

            {/* Footer Link */}
            <p class="mt-6 text-center text-xs text-zinc-500">
              {copy.value.switchAuthPrompt}{" "}
              <a
                href={copy.value.switchAuthAction.href}
                class="font-medium text-sky-600 hover:text-sky-700 transition-colors"
              >
                {copy.value.switchAuthAction.label}
              </a>
            </p>
          </>
        </div>
        <Show when={!!copy.value.termsDisclaimer}>
          <p
            class="mt-6 text-center text-[11px] text-zinc-400 [&_a]:underline [&_a]:hover:text-zinc-600"
            onMount={(e) => {
              const termsDisclaimer = copy.peek().termsDisclaimer;
              if (e && termsDisclaimer) {
                (e as HTMLParagraphElement).innerHTML = termsDisclaimer ?? "";
              }
            }}
          />
        </Show>
      </div>
    </section>
  );
}
