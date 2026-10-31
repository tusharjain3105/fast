import type * as Oxc from "oxc-parser";

// oxc-parser loads a native binding when it is first evaluated, and a binding cannot load from
// inside a `fast build --compile` binary (PRD-152). Loading it on first use keeps it out of any
// process that never parses: a production server only serves code that is already compiled.
let loaded: typeof Oxc | null = null;

function load(): typeof Oxc {
  // oxlint-disable-next-line typescript/no-require-imports -- a require() runs on first call; an import would run at startup
  loaded ??= require("oxc-parser") as typeof Oxc;
  return loaded;
}

export const parseSync: typeof Oxc.parseSync = (...args) => load().parseSync(...args);

/** oxc-parser's Visitor, constructed on first use: `new Visitor({...})` works as before. */
export const Visitor = function Visitor(visitors: ConstructorParameters<typeof Oxc.Visitor>[0]) {
  return new (load().Visitor)(visitors);
} as unknown as typeof Oxc.Visitor;
