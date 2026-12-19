export const ArrowRightIcon = (props: { class?: string }) => (
  <svg
    class={props.class ?? "h-4 w-4"}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    aria-hidden="true"
  >
    <path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6 6 6-6 6" />
  </svg>
);

export const CategoryBadge = (props: { label: string; dot?: boolean }) => (
  <span class="inline-flex items-center gap-2 rounded-full border border-sky-100 bg-sky-50/90 px-2.5 py-0.5 text-xs font-mono text-sky-700">
    {props.dot && <span class="h-1.5 w-1.5 rounded-full bg-sky-500" />}
    {props.label}
  </span>
);
