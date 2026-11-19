// What the app frame may tell Studio (PRD-154 step 2, security review). The app is the user's
// code and can post anything, so a message is accepted only in the exact shapes the frame
// helper sends, with every string clamped before Studio shows it or sends it to Claude.

export const FRAME_TEXT_MAX = 200;
const PATH_MAX = 2048;
const CLASSES_MAX = 8;
const TAG = /^[a-z][a-z0-9-]{0,39}$/;

export interface FrameElement {
  tag: string;
  id: string | null;
  classes: string[];
  text: string;
  selector: string;
}

export type FrameMessage =
  { type: "location"; path: string } | { type: "pick"; element: FrameElement } | { type: "key" };

function clamp(value: string, max = FRAME_TEXT_MAX): string {
  // Control characters could hide text from the person reading the card.
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ");
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function elementOf(value: unknown): FrameElement | null {
  if (!isRecord(value)) return null;
  const { tag, id, classes, text, selector } = value;
  if (typeof tag !== "string" || !TAG.test(tag)) return null;
  if (typeof text !== "string" || typeof selector !== "string") return null;
  if (id !== undefined && id !== null && typeof id !== "string") return null;
  const list = Array.isArray(classes) ? classes : [];
  return {
    tag,
    id: typeof id === "string" && id !== "" ? clamp(id) : null,
    classes: list
      .filter((name): name is string => typeof name === "string")
      .slice(0, CLASSES_MAX)
      .map((name) => clamp(name, 60)),
    text: clamp(text),
    selector: clamp(selector),
  };
}

/** The message, if it is one the frame helper sends; null for anything else. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data) || data.source !== "fast-app") return null;
  if (data.type === "location") {
    const path = data.path;
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return null;
    return { type: "location", path: path.slice(0, PATH_MAX) };
  }
  if (data.type === "pick") {
    const element = elementOf(data.element);
    return element === null ? null : { type: "pick", element };
  }
  if (data.type === "key" && data.key === "mod+j") return { type: "key" };
  return null;
}

/**
 * The app's origin for the frame: the other loopback name from the one Studio is open on, so
 * the browser never sends Studio's cookie (scoped to Studio's host, not its port) to the app.
 */
export function frameOrigin(devUrl: string, studioHostname: string): string {
  const url = new URL(devUrl);
  url.hostname = studioHostname === "localhost" ? "127.0.0.1" : "localhost";
  return url.origin;
}

/** The exact text a picked element adds to the next message, shown before it is sent. */
export function contextFor(element: FrameElement, path: string, file: string | null): string {
  return [
    `The user selected an element on ${clamp(path, PATH_MAX)} in the running app:`,
    `<${element.tag}> ${element.selector}${element.text === "" ? "" : `, text "${element.text}"`}.`,
    file === null ? "" : `The page's route file is ${file}.`,
  ]
    .filter((line) => line !== "")
    .join(" ");
}

const LIVE_TARGET_MAX = 300;

export interface LiveTarget {
  component?: string;
  src?: string;
}

function liveField(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const bad = value === "" || value.length > LIVE_TARGET_MAX || /[\u0000-\u001f\u007f]/.test(value);
  return bad ? null : value;
}

/**
 * PRD-85: Studio's highlight or select for the app frame, in the exact shape the frame helper
 * accepts (`core/src/devtools/highlight.ts`), or null when the frame would drop it.
 */
export function liveCommand(
  type: "highlight" | "select",
  target: LiveTarget | null,
): { type: "highlight" | "select"; target: LiveTarget | null } | null {
  if (target === null) return { type, target: null };
  const component = liveField(target.component);
  const src = liveField(target.src);
  if (component === null || src === null) return null;
  if (component === undefined && src === undefined) return null;
  const clean: LiveTarget = {};
  if (component !== undefined) clean.component = component;
  if (src !== undefined) clean.src = src;
  return { type, target: clean };
}
