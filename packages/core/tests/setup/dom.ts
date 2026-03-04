import { GlobalRegistrator } from "@happy-dom/global-registrator";

// Register happy-dom globals synchronously before any DOM test runs.
// This sets window, document, HTMLElement, etc. as globalThis properties.
GlobalRegistrator.register();
