import "./global.css";
import type { LayoutProps } from "@fast/core";

import appConfig from "../configs/app.config";

export const title = appConfig.seo.defaultTitle;

export default function RootLayout({ children }: LayoutProps) {
  return children;
}
