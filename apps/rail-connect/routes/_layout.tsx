import "./global.css";
import type { LayoutProps } from "@fast/core";

export default function RootLayout({ children }: LayoutProps): Node {
  return (
    <div className="min-h-screen">
      <link rel="stylesheet" href="/fonts/fonts.css" />
      {children}
    </div>
  );
}
