import { Dynamic } from "@fast/core";

import { PreferencesPanel } from "../../components/preferences-panel";

export const renderMode = "ppr";

export default function PreferencesPpr(): Node {
  return (
    <>
      <PreferencesPanel mode="ppr" />
      <Dynamic fallback={<i>wait</i>}>
        <b data-testid="prefs-hole">hole</b>
      </Dynamic>
    </>
  );
}
