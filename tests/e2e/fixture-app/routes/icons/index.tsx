// PRD-131: Iconify icons in both import forms and an SVG file as a component.
import { state } from "@fast/core";
import { Accessibility } from "~icons/radix-icons";
import { House, Menu as MenuIcon } from "~icons/lucide";
import Bell from "~icons/lucide/bell";

import Logo from "./logo.svg?component";

export default function IconsPage() {
  const big = state(false);

  return (
    <section data-testid="icons-page" style={{ color: "rgb(200, 30, 40)" }}>
      <button data-testid="icons-toggle" onClick={() => (big.value = !big.value)}>
        toggle
      </button>
      <House data-testid="icon-house" class={big.value ? "big" : "small"} />
      <MenuIcon data-testid="icon-menu" aria-label="Menu" />
      <Bell data-testid="icon-bell" title="Notifications" width="2em" />
      <Accessibility data-testid="icon-radix" />
      <Logo data-testid="icon-logo" class="logo" />
      <a href="/icons/other" data-testid="icons-link-other">
        other
      </a>
    </section>
  );
}
