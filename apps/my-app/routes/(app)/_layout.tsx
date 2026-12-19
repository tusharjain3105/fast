import { For, LayoutProps } from "@fast/core";

import appConfig from "../../configs/app.config";

export default function Layout(props: LayoutProps) {
  return (
    <div class="min-h-screen flex flex-col bg-white text-zinc-900 antialiased selection:bg-sky-100 selection:text-sky-900">
      <Header />

      {props.children}

      <footer></footer>
    </div>
  );
}

const Header = () => (
  <header class="fixed top-6 inset-x-0 z-50 flex justify-center px-4 pointer-events-none">
    <nav class="pointer-events-auto flex items-center gap-1 p-1.5 rounded-full bg-white/75 backdrop-blur-xl border border-sky-100/90 shadow-[0_8px_30px_rgba(14,165,233,0.12)] ring-1 ring-zinc-950/5">
      {/* Minimal blog brand mark */}
      <a
        href="/"
        class="flex items-center gap-2 pl-3 pr-2.5 py-1.5 text-sm font-semibold tracking-tight text-zinc-950"
      >
        <span class="h-2 w-2 rounded-full bg-sky-500 shadow-[0_0_8px_rgba(14,165,233,0.7)]" />
        <span>Journal</span>
      </a>

      <div class="h-4 w-px bg-zinc-200/80" aria-hidden="true" />

      <ul class="flex items-center gap-1">
        <For each={appConfig.menus.primary}>
          {(item) => (
            <li>
              <a
                {...item.linkProps}
                class="block px-3.5 py-1.5 rounded-full text-sm font-medium text-zinc-600 hover:text-sky-700 hover:bg-sky-50/90 active:scale-95 transition-all duration-200 cursor-pointer"
              >
                {item.label}
              </a>
            </li>
          )}
        </For>
      </ul>

      <div class="h-4 w-px bg-zinc-200/80" aria-hidden="true" />

      <AuthButtons />
    </nav>
  </header>
);

const AuthButtons = () => (
  <div class="flex items-center gap-1 pl-1">
    <a
      href="/login"
      class="px-3.5 py-1.5 rounded-full text-sm font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100/80 active:scale-95 transition-all duration-200"
    >
      Sign in
    </a>
    <a
      href="/signup"
      class="px-4 py-1.5 rounded-full text-sm font-medium bg-zinc-950 text-white shadow-sm shadow-zinc-950/15 hover:bg-sky-600 hover:shadow-sky-500/25 active:scale-95 transition-all duration-200"
    >
      Sign up
    </a>
  </div>
);
