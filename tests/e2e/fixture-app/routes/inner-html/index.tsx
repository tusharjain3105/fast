import { InnerHtmlPanel } from "../../components/inner-html-panel";

export const renderMode = "ssr";

export default function InnerHtmlSsr(): Node {
  return <InnerHtmlPanel mode="ssr" />;
}
