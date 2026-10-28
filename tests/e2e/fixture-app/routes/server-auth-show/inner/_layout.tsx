// A nested layout inside the swapped branch: its Outlet and page render too.
import type { LayoutProps } from "@fast/core";

export default function ServerAuthShowInnerLayout({ children }: LayoutProps) {
  return <div data-testid="show-inner-layout">{children}</div>;
}
