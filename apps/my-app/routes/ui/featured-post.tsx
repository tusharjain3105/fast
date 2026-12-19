import { For } from "@fast/core";

import { AmbientSplashes } from "./ambient-splashes";
import { ArrowRightIcon, CategoryBadge } from "./index";
import { FeaturedPostCard, Post, PostCard } from "./post-cards";

interface FeaturedPostsProps {
  featured: Post;
  posts: Post[];
}

export const FeaturedPosts = (props: FeaturedPostsProps) => {
  return (
    <section class="relative bg-white py-24 lg:py-32">
      <AmbientSplashes variant="subtle" />

      <div class="relative mx-auto max-w-6xl px-6 space-y-8">
        <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4">
          <div class="space-y-2">
            <CategoryBadge label="Latest Writing" dot />
            <h2 class="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-950">
              Essays &amp; Field Notes
            </h2>
          </div>

          <a
            href="/blogs"
            class="group inline-flex items-center gap-1.5 text-sm font-medium text-zinc-600 hover:text-sky-600 transition-colors"
          >
            View all posts
            <ArrowRightIcon class="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
          </a>
        </div>

        <FeaturedPostCard post={props.featured} />

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <For each={props.posts}>{(post: Post) => <PostCard post={post} />}</For>
        </div>
      </div>
    </section>
  );
};
