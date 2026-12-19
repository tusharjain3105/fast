import type { LayoutProps } from "@fast/core";

import { Footer, Header } from "./_landing";
import "./global.css";
import "./docs.css";

export default function RootLayout({ children }: LayoutProps) {
  return (
    <>
      <Header />
      {children}
      <Footer />
    </>
  );
}
