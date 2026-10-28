import { PreferencesPanel } from "../../components/preferences-panel";

export const renderMode = "isr";
export const revalidate = 60;

export default function PreferencesIsr(): Node {
  return <PreferencesPanel mode="isr" />;
}
