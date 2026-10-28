import "./preferences.css";

export default function PreferencesLayout(props: { children: Node }): Node {
  return <main class="prefs">{props.children}</main>;
}
