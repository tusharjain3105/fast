type SplashVariant = "sky" | "subtle" | "indigo";

interface AmbientSplashesProps {
  variant?: SplashVariant;
  class?: string;
}

const variantColors: Record<SplashVariant, [string, string, string]> = {
  sky: ["bg-sky-200/50", "bg-blue-100/70", "bg-indigo-100/50"],
  subtle: ["bg-sky-100/40", "bg-blue-50/60", "bg-slate-100/40"],
  indigo: ["bg-indigo-200/45", "bg-sky-100/60", "bg-violet-100/45"],
};

export const AmbientSplashes = (props: AmbientSplashesProps) => {
  const [topLeft, midRight, bottomCenter] = variantColors[props.variant ?? "sky"];

  return (
    <div
      aria-hidden="true"
      class={`pointer-events-none absolute inset-0 overflow-hidden ${props.class ?? ""}`}
    >
      <div class={`absolute -top-32 -left-24 h-112 w-md rounded-full blur-3xl ${topLeft}`} />
      <div class={`absolute top-1/3 right-0 size-96 rounded-full blur-3xl ${midRight}`} />
      <div class={`absolute bottom-28 left-1/3 size-80 rounded-full blur-3xl ${bottomCenter}`} />
    </div>
  );
};
