import { ArrowRightIcon, CategoryBadge } from "./index";

export interface Post {
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  date: string;
  readTime: string;
  issue?: string;
}

export const FeaturedPostCard = (props: { post: Post }) => {
  const { post } = props;

  return (
    <a
      href={`/blogs/${post.slug}`}
      class="group relative block overflow-hidden rounded-3xl bg-white/80 backdrop-blur-xl border border-sky-100/90 shadow-[0_20px_60px_-15px_rgba(14,165,233,0.14)] hover:border-sky-200 hover:shadow-[0_24px_70px_-15px_rgba(14,165,233,0.22)] hover:-translate-y-1 transition-all duration-300"
    >
      <div class="grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div class="lg:col-span-7 p-8 sm:p-10 flex flex-col justify-between space-y-6">
          <div class="space-y-4">
            <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
              <CategoryBadge label={`Featured · ${post.category}`} />
              <span class="text-zinc-400">{post.date}</span>
              <span class="text-zinc-300">/</span>
              <span class="text-zinc-400">{post.readTime}</span>
            </div>

            <h3 class="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-950 group-hover:text-sky-700 transition-colors leading-snug">
              {post.title}
            </h3>

            <p class="text-zinc-500 leading-relaxed max-w-xl">{post.excerpt}</p>
          </div>

          <div class="inline-flex items-center gap-2 text-sm font-medium text-zinc-950 group-hover:text-sky-600 transition-colors">
            Read full essay
            <ArrowRightIcon class="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
          </div>
        </div>

        {/* Minimal Futuristic Accent Panel */}
        <div class="lg:col-span-5 relative min-h-50 bg-linear-to-br from-sky-50/90 via-blue-50/50 to-white border-t lg:border-t-0 lg:border-l border-sky-100/80 p-8 flex flex-col justify-between overflow-hidden">
          <div
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 bg-[radial-gradient(#94a3b8_1px,transparent_1px)] bg-size-[20px_20px] opacity-25"
          />
          <div
            aria-hidden="true"
            class="pointer-events-none absolute -bottom-12 -right-12 h-44 w-44 rounded-full bg-sky-300/25 blur-2xl group-hover:scale-110 transition-transform duration-500"
          />

          <div class="relative flex items-center justify-between text-xs font-mono text-zinc-400">
            <span>{post.issue ?? "Issue #42"}</span>
            <span class="h-2 w-2 rounded-full bg-sky-500 shadow-[0_0_8px_rgba(14,165,233,0.7)]" />
          </div>

          <div class="relative space-y-2.5 my-6">
            <div class="h-2 w-3/4 rounded-full bg-sky-900/10" />
            <div class="h-2 w-full rounded-full bg-sky-900/10" />
            <div class="h-2 w-2/3 rounded-full bg-sky-500/25" />
          </div>

          <div class="relative flex items-center justify-between text-[11px] font-mono text-sky-700/80">
            <span>Editorial Pick</span>
            <span>→</span>
          </div>
        </div>
      </div>
    </a>
  );
};

export const PostCard = (props: { post: Post }) => {
  const { post } = props;

  return (
    <a
      href={`/blogs/${post.slug}`}
      class="group flex flex-col justify-between rounded-3xl bg-white/75 backdrop-blur-md border border-zinc-200/80 p-6 sm:p-7 hover:border-sky-200 hover:bg-white hover:shadow-[0_16px_40px_-12px_rgba(14,165,233,0.14)] hover:-translate-y-1 transition-all duration-300"
    >
      <div class="space-y-4">
        <div class="flex items-center justify-between text-xs font-mono">
          <CategoryBadge label={post.category} />
          <span class="text-zinc-400">{post.readTime}</span>
        </div>

        <h3 class="text-lg font-semibold tracking-tight text-zinc-950 group-hover:text-sky-700 transition-colors leading-snug">
          {post.title}
        </h3>

        <p class="text-sm text-zinc-500 leading-relaxed line-clamp-3">{post.excerpt}</p>
      </div>

      <div class="mt-6 pt-4 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-400">
        <span class="font-mono">{post.date}</span>
        <span class="font-medium text-zinc-700 group-hover:text-sky-600 inline-flex items-center gap-1 transition-colors">
          Read
          <ArrowRightIcon class="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
        </span>
      </div>
    </a>
  );
};
