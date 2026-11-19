// The workbench's icons: inline stroke SVG, coloured by currentColor, hidden from screen readers
// (every button that shows one has its own label).

function icon(size: number, ...paths: Node[]): Node {
  return (
    <svg
      width={String(size)}
      height={String(size)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {paths}
    </svg>
  ) as Node;
}

export function LogoIcon(): Node {
  return icon(20, (<path d="M13 2 4 14h7l-1 8 9-12h-7z" />) as Node);
}

export function SendIcon(): Node {
  return icon(16, (<path d="M12 19V5M6 11l6-6 6 6" />) as Node);
}

export function StopIcon(): Node {
  return icon(14, (<rect x="6" y="6" width="12" height="12" rx="1" />) as Node);
}

export function SidebarIcon(): Node {
  return icon(
    16,
    (<rect x="3" y="4" width="18" height="16" rx="2" />) as Node,
    (<path d="M15 4v16" />) as Node,
  );
}

export function ExpandIcon(): Node {
  return icon(15, (<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />) as Node);
}

export function CollapseIcon(): Node {
  return icon(15, (<path d="M5 12h14" />) as Node);
}

export function PlusIcon(): Node {
  return icon(15, (<path d="M12 5v14M5 12h14" />) as Node);
}

export function CloseIcon(): Node {
  return icon(15, (<path d="M6 6l12 12M18 6 6 18" />) as Node);
}

export function ReloadIcon(): Node {
  return icon(15, (<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />) as Node);
}

export function ExternalIcon(): Node {
  return icon(
    15,
    (
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    ) as Node,
  );
}
