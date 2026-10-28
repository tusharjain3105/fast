// Compile a Studio UI .tsx into browser-ready JS. The Studio UI imports only bare
// `@fast/core*` specifiers (resolved by the shell's import map), so — unlike the page
// pipeline — no relative-path remapping is needed. We only have to re-inject the
// imports that Bun's browser-target transpiler references but does not emit (the JSX
// runtime, Fragment, and compiler-generated reactivity helpers like compute()).

// Reactivity/event helpers the Fast compiler may emit calls to without an import.
const AUTO_INJECT_SYMBOLS = [
  "compute",
  "_bindSource",
  "registerEvent",
  "registerLifecycle",
  "registerValueChange",
  "registerDebouncedChange",
  "registerDebouncedClick",
  "registerClickOutside",
  "registerVisible",
  "registerHidden",
  "registerResize",
  "registerFocusWithin",
  "registerBlurWithin",
];

/**
 * Prepend the import statements that browser-target transpilation references but omits:
 * the mangled `jsxDEV_*` runtime binding, a `Fragment_*` binding, and any
 * compiler-emitted reactivity helpers. All resolve via the shell's import map.
 */
export function injectFastImports(js: string): string {
  let result = js;

  const jsxMatch = result.match(/\b(jsxDEV_[a-z0-9]+)\(/);
  if (jsxMatch && !result.includes("import { jsxDEV")) {
    result = `import { jsxDEV as ${jsxMatch[1]} } from "@fast/core/jsx-dev-runtime";\n${result}`;
  }

  const fragMatch = result.match(/\b(Fragment_[a-z0-9]+)\b/);
  if (fragMatch && !result.includes("import { Fragment")) {
    result = `import { Fragment as ${fragMatch[1]} } from "@fast/core/jsx-dev-runtime";\n${result}`;
  }

  const needed = AUTO_INJECT_SYMBOLS.filter(
    (sym) =>
      new RegExp(`\\b${sym}\\(`).test(result) &&
      !new RegExp(`\\bimport\\b[^;]*\\b${sym}\\b`).test(result) &&
      !new RegExp(`\\bfunction\\s+${sym}\\b`).test(result),
  );
  if (needed.length > 0) {
    result = `import { ${needed.join(", ")} } from "@fast/core";\n${result}`;
  }

  return result;
}
