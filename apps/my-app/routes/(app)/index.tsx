import { AmbientSplashes } from "../ui/ambient-splashes";
import { FeaturedPosts } from "../ui/featured-post";
import { Post } from "../ui/post-cards";

export const renderMode = "static";

export default function Page() {
  return (
    <main class="flex-1">
      <Hero />
      <FeaturedPosts featured={dummyFeatured} posts={dummyPosts} />
    </main>
  );
}

export const Hero = () => {
  return (
    <section class="relative overflow-hidden bg-white min-h-[88vh] flex items-center pt-16">
      {/* Ambient bluish splashes */}
      <AmbientSplashes />

      {/* Subtle architectural dot grid */}
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] bg-size-[28px_28px] opacity-35 mask-[radial-gradient(ellipse_at_center,black_40%,transparent_80%)]"
      />

      <div class="relative mx-auto max-w-6xl w-full px-6 py-20 lg:py-28">
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-12 items-center">
          {/* Left: Futuristic Minimal Editorial Prop */}
          <div class="relative flex items-center justify-center min-h-85 sm:min-h-100">
            {/* Outer rotating hairline ring */}
            <div class="absolute h-72 w-72 sm:h-80 sm:w-80 rounded-full border border-dashed border-sky-300/70 animate-spin [animation-duration:40s]" />

            {/* Inner counter-rotating ring with orbital dot */}
            <div class="absolute h-56 w-56 sm:h-64 sm:w-64 rounded-full border border-blue-200/80 animate-spin [animation-duration:24s] [animation-direction:reverse]">
              <span class="absolute -top-1.5 left-1/2 -translate-x-1/2 h-3 w-3 rounded-full bg-sky-500 shadow-[0_0_12px_rgba(14,165,233,0.8)]" />
            </div>

            {/* Soft core glow */}
            <div class="absolute h-40 w-40 rounded-full bg-sky-400/20 blur-2xl animate-pulse [animation-duration:4s]" />

            {/* Central glassmorphic article preview card */}
            <div class="relative z-10 w-68 sm:w-76 rounded-3xl bg-white/80 backdrop-blur-xl border border-sky-100 shadow-[0_20px_60px_-15px_rgba(14,165,233,0.18)] p-6 transition-transform duration-500 hover:-translate-y-1.5">
              <div class="flex items-center justify-between mb-5">
                <span class="text-[11px] font-mono uppercase tracking-wider text-sky-600 bg-sky-50 px-2.5 py-0.5 rounded-full border border-sky-100">
                  Featured Essay
                </span>
                <span class="text-[11px] font-mono text-zinc-400">5 min read</span>
              </div>

              {/* Minimal typographic preview lines */}
              <div class="space-y-2.5 mb-6">
                <div class="h-3.5 w-4/5 rounded-full bg-zinc-900/85" />
                <div class="h-3.5 w-3/5 rounded-full bg-zinc-900/65" />
                <div class="pt-2 space-y-2">
                  <div class="h-2 w-full rounded-full bg-zinc-200/90 animate-pulse [animation-delay:0ms]" />
                  <div class="h-2 w-11/12 rounded-full bg-zinc-200/80 animate-pulse [animation-delay:200ms]" />
                  <div class="h-2 w-4/6 rounded-full bg-sky-200/80 animate-pulse [animation-delay:400ms]" />
                </div>
              </div>

              {/* Subtle reading progress bar */}
              <div class="pt-3 border-t border-zinc-100 flex items-center justify-between gap-3">
                <div class="h-1.5 flex-1 rounded-full bg-zinc-100 overflow-hidden">
                  <div class="h-full w-2/3 rounded-full bg-linear-to-r from-sky-500 to-blue-500 animate-pulse" />
                </div>
                <span class="text-[10px] font-mono text-zinc-400">Issue #42</span>
              </div>
            </div>

            {/* Floating satellite badge */}
            <div class="absolute bottom-6 right-4 sm:right-10 z-20 flex items-center gap-2.5 rounded-2xl bg-white/90 backdrop-blur-md border border-zinc-200/80 px-3.5 py-2 shadow-lg shadow-sky-900/5 animate-bounce [animation-duration:5s]">
              <span class="flex h-6 w-6 items-center justify-center rounded-full bg-sky-500/10 text-sky-600">
                <svg
                  class="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"
                  />
                </svg>
              </span>
              <div class="leading-tight">
                <p class="text-[11px] font-medium text-zinc-900">New Post</p>
                <p class="text-[10px] text-zinc-400">Published today</p>
              </div>
            </div>
          </div>

          {/* Right: Editorial Content + CTAs */}
          <div class="flex flex-col items-start text-left space-y-6">
            <div class="inline-flex items-center gap-2 rounded-full border border-sky-200/80 bg-sky-50/70 px-3.5 py-1 text-xs font-medium text-sky-700 backdrop-blur-sm">
              <span class="h-1.5 w-1.5 rounded-full bg-sky-500 animate-pulse" />
              Digital Journal &amp; Essays
            </div>

            <h1 class="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-zinc-950 leading-[1.08]">
              Clear thinking on{" "}
              <span class="bg-linear-to-r from-sky-600 via-blue-600 to-indigo-500 bg-clip-text text-transparent">
                code, design &amp; craft.
              </span>
            </h1>

            <p class="max-w-lg text-base sm:text-lg text-zinc-500 leading-relaxed">
              Deep dives, field notes, and quiet essays on building modern software. Written slowly,
              published without the noise.
            </p>

            <div class="flex flex-wrap items-center gap-3.5 pt-2">
              <a
                href="/blogs"
                class="group inline-flex items-center gap-2 rounded-full bg-zinc-950 px-6 py-3 text-sm font-medium text-white shadow-lg shadow-zinc-950/15 hover:bg-sky-600 hover:shadow-sky-500/25 active:scale-95 transition-all duration-200"
              >
                Read the Blog
                <svg
                  class="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6 6 6-6 6" />
                </svg>
              </a>

              <a
                href="/about"
                class="inline-flex items-center rounded-full border border-zinc-200 bg-white/80 backdrop-blur-sm px-6 py-3 text-sm font-medium text-zinc-700 hover:border-sky-200 hover:bg-sky-50/50 hover:text-zinc-950 active:scale-95 transition-all duration-200"
              >
                About Me
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

const dummyFeatured: Post = {
  slug: "designing-quiet-interfaces",
  title: "Designing Quiet Interfaces in an Age of Noise",
  excerpt:
    "Why the best developer tools and digital publications rely on restraint, whitespace, and subtle motion rather than visual clutter.",
  category: "Design",
  date: "Nov 18, 2026",
  readTime: "6 min read",
  issue: "Issue #42",
};

const dummyPosts: Post[] = [
  {
    slug: "zero-runtime-css-patterns",
    title: "Minimal CSS Patterns for High-Velocity UI",
    excerpt:
      "Practical ways to achieve depth, glassmorphism, and micro-interactions using nothing but utility classes.",
    category: "Engineering",
    date: "Nov 12, 2026",
    readTime: "4 min read",
  },
  {
    slug: "notes-on-fast-web-apps",
    title: "Field Notes on Sub-50ms Web Apps",
    excerpt:
      "What actually moves the needle when optimizing perceived performance, bundle size, and hydration overhead.",
    category: "Performance",
    date: "Nov 05, 2026",
    readTime: "5 min read",
  },
  {
    slug: "writing-as-a-thinking-tool",
    title: "Writing as a Debugging Tool for Complex Systems",
    excerpt:
      "How forcing yourself to explain an architecture in plain prose exposes edge cases before you write a single line of code.",
    category: "Craft",
    date: "Oct 28, 2026",
    readTime: "3 min read",
  },
];
