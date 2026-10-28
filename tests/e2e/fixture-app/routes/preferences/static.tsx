import { PreferencesPanel } from "../../components/preferences-panel";

export const renderMode = "static";

export default function PreferencesStatic(): Node {
  return <PreferencesPanel mode="static" />;
}
