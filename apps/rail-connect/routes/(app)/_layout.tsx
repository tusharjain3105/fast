import type { LayoutProps } from "@fast/core";

import { appConfig } from "../../configs/app.config";

export default function AppLayout({ children }: LayoutProps): Node {
  return (
    <div>
      <header>
        <a href="/">{appConfig.brand.name}</a>
      </header>
      <main>{children}</main>
    </div>
  );
}
