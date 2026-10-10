// Studio's icons: inline stroke SVG, sized by the caller, coloured by currentColor
// unless a design colour is fixed.

type IconProps = { size?: number; color?: string };

function frame(size: number, color: string, ...paths: Node[]): Node {
  return (
    <svg
      width={String(size)}
      height={String(size)}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {paths}
    </svg>
  ) as Node;
}

export function BoltIcon({ size = 22 }: IconProps): Node {
  return frame(size, "var(--sig)", (<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" />) as Node);
}

export function SearchIcon({ size = 14 }: IconProps): Node {
  return frame(
    size,
    "var(--muted)",
    (<circle cx="11" cy="11" r="7" />) as Node,
    (<path d="M20 20l-4-4" />) as Node,
  );
}

export function CheckIcon({ size = 16, color = "currentColor" }: IconProps): Node {
  return frame(size, color, (<path d="M5 12l5 5 9-10" />) as Node);
}

export function ArrowRightIcon({ size = 16, color = "var(--muted)" }: IconProps): Node {
  return frame(size, color, (<path d="M5 12h14M13 6l6 6-6 6" />) as Node);
}

export function AlertIcon({ size = 18, color = "currentColor" }: IconProps): Node {
  return frame(
    size,
    color,
    (<circle cx="12" cy="12" r="9" />) as Node,
    (<path d="M12 8v5M12 16h.01" />) as Node,
  );
}

export function SunIcon({ size = 16 }: IconProps): Node {
  return frame(
    size,
    "currentColor",
    (<circle cx="12" cy="12" r="4" />) as Node,
    (
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    ) as Node,
  );
}

export function MoonIcon({ size = 16 }: IconProps): Node {
  return frame(
    size,
    "currentColor",
    (<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />) as Node,
  );
}

export function CopyIcon({ size = 14 }: IconProps): Node {
  return frame(
    size,
    "currentColor",
    (<rect x="9" y="9" width="11" height="11" rx="2" />) as Node,
    (<path d="M5 15V5a2 2 0 0 1 2-2h10" />) as Node,
  );
}
