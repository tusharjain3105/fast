// The root `bun run check` excludes `.fast/`, where `fast dev` writes the exact icon
// types, so this wildcard keeps per-icon imports typed there. A missing icon still
// fails `fast build`. Logged in docs/gaps.md.
declare module "~icons/lucide/*" {
  const Icon: import("@fast/core").IconComponent;
  export default Icon;
}
