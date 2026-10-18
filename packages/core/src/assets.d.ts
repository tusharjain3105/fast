// Ambient declarations for non-code imports the Fast pipeline understands.
//
// `import "./global.css"` is how a page or layout attaches a stylesheet: the
// dev server collects it during SSR and the build emits it as an asset. Without
// a declaration TypeScript reports "Cannot find module or type declarations for
// side-effect import", so every app with a stylesheet failed to type-check.

declare module "*.css" {
  const content: string;
  export default content;
}

declare module "*.svg" {
  const src: string;
  export default src;
}

// PRD-131: the compiler inlines the file as a component (packages/compiler/src/icons.ts).
declare module "*.svg?component" {
  const Component: import("./dom/icon").IconComponent;
  export default Component;
}

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.jpg" {
  const src: string;
  export default src;
}

declare module "*.webp" {
  const src: string;
  export default src;
}
