import type { LayoutProps } from "@fast/core";

import "./global.css";

export default function RootLayout({ children }: LayoutProps) {
  return <div class="site">{children}</div>;
}
