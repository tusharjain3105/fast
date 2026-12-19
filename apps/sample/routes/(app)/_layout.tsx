import { For, LayoutProps, url } from "@fast/core";
import cn from "cnfast";
import Search from "~icons/lucide/search";

import appConfig from "../../configs/app.config";
import globalStore from "../../stores/global.store";

export default function AppLayout({ children }: LayoutProps) {
  const onMouseEnter = (e: MouseEvent) => {
    const searchEle = e.currentTarget as HTMLElement;
    const input = searchEle.querySelector("input");
    input?.focus();
  };

  return (
    <div>
      <header class="flex items-center px-6 py-4 shadow justify-between">
        {/* Brand */}
        <div>
          <a href="/" class="text-lg font-bold text-primary-800">
            {appConfig.brand.name}
          </a>
        </div>

        <div className="flex gap-4 items-center">
          {/* Search */}
          <search
            class={cn(
              "group/search relative w-8 h-8 hover:w-sm rounded-full transition-all hover:bg-neutral-100 border-neutral-100 text-sm px-2 overflow-clip",
              globalStore.search && "w-sm",
            )}
            onMouseEnter={onMouseEnter}
          >
            <input
              class="inset-0 focus:border-neutral-200 focus:outline-none focus:ring-0 h-full"
              placeholder="Search products..."
              bind:value={globalStore.search}
            />
            <button class="text-sm rounded-md bg-white group-hover/search:bg-neutral-100 absolute top-1/2 -translate-y-1/2 p-2 right-0 w-8">
              {/*<img src="/search.svg" />*/}
              <Search />
            </button>
          </search>

          {/* Navigation */}
          <ul className="flex gap-2 items-center">
            <For each={appConfig.navs.main}>
              {(item: (typeof appConfig.navs.main)[number]) => (
                <li>
                  <a
                    href={item.href}
                    target={item.isExternal ? "__blank" : undefined}
                    class={cn(
                      "text-sm",
                      url.pathname === item.href &&
                        "text-primary-600 border-b pb-1 border-b-primary-600",
                    )}
                    data-active={url.pathname === item.href ? "true" : undefined}
                  >
                    {item.label}
                  </a>
                </li>
              )}
            </For>
          </ul>
        </div>
      </header>
      {children}
      <footer></footer>
    </div>
  );
}
