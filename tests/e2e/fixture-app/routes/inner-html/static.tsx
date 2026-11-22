import { InnerHtmlPanel } from "../../components/inner-html-panel";

export const renderMode = "static";

export default function InnerHtmlStatic(): Node {
  return <InnerHtmlPanel mode="static" />;
}
