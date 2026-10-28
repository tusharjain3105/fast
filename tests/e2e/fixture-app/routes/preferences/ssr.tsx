import { PreferencesPanel } from "../../components/preferences-panel";

export const renderMode = "ssr";

export default function PreferencesSsr(): Node {
  return <PreferencesPanel mode="ssr" />;
}
