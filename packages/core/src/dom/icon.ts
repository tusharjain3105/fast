// PRD-131: the component behind `~icons/<set>/<name>` and `./file.svg?component`.
// The compiler parses the SVG at build time and passes its tree here, so no icon
// library and no markup parser reach the browser.

import { _ssrStringMode } from "../reactivity/env";
import { h } from "./h";

const SVG_NS = "http://www.w3.org/2000/svg";

/** One parsed SVG element: tag, attributes, children (elements or text). */
export type IconNode = [tag: string, attributes: Record<string, string>, children: IconChild[]];
export type IconChild = IconNode | string;

/** Props every icon component takes. Other SVG attributes pass through to the `<svg>`. */
export interface IconProps {
  class?: unknown;
  className?: unknown;
  style?: unknown;
  /** Default: `1em`, times `icons.scale`. */
  width?: string | number;
  /** Default: `1em`, times `icons.scale`. */
  height?: string | number;
  /** Labels the icon: adds `role="img"` instead of `aria-hidden="true"`. */
  "aria-label"?: string;
  /** Rendered as the SVG's `<title>`; labels the icon like `aria-label`. */
  title?: string;
  [attribute: string]: unknown;
}

export type IconComponent = (props?: IconProps) => Node;

// Client builds go through createElementNS for every node: h() picks the SVG
// namespace from a fixed tag list, and an icon may use tags outside it.
function buildDom(node: IconChild): Node {
  if (typeof node === "string") return document.createTextNode(node);
  const [tag, attributes, children] = node;
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  for (const child of children) el.appendChild(buildDom(child));
  return el;
}

function buildMarkup(node: IconChild): Node | string {
  if (typeof node === "string") return node;
  const [tag, attributes, children] = node;
  return h(tag, { ...attributes }, ...(children.map(buildMarkup) as Node[]));
}

/**
 * Makes the component for one parsed SVG. Called by compiled code only.
 * `root` is the `<svg>` with the defaults the compiler chose (size, class).
 */
export function _icon(root: IconNode): IconComponent {
  const [, rootAttributes, children] = root;
  return function Icon(props: IconProps = {}): Node {
    const { children: _ignored, title, class: classProp, className, ...rest } = props;
    const attributes: Record<string, unknown> = { ...rootAttributes };
    for (const [name, value] of Object.entries(rest)) {
      if (value !== undefined) attributes[name] = value;
    }

    // The compiled default class comes first and the caller's is added to it.
    const userClass = classProp ?? className;
    if (userClass !== undefined) {
      if (attributes.class === undefined) attributes.class = userClass;
      else attributes.className = userClass;
    }

    const labelled = title !== undefined || attributes["aria-label"] !== undefined;
    if (!labelled && attributes["aria-hidden"] === undefined) attributes["aria-hidden"] = "true";
    if (labelled && attributes.role === undefined) attributes.role = "img";

    if (_ssrStringMode) {
      const titleMarkup = title === undefined ? [] : [h("title", {}, String(title))];
      return h("svg", attributes, ...titleMarkup, ...(children.map(buildMarkup) as Node[]));
    }
    // A <title> built by h() would be an HTML element, which an SVG ignores.
    const titleNode = title === undefined ? [] : [buildDom(["title", {}, [String(title)]])];
    return h("svg", attributes, ...titleNode, ...children.map(buildDom));
  };
}
