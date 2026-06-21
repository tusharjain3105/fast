import { compute, state } from "@fast/core";

import type { BlogPost } from "./data";
import { CATEGORY_COLORS, CATEGORY_LABELS, formatDate, getAllPosts } from "./data";

// ---------------------------------------------------------------------------
// Blog listing page — /blog
// ---------------------------------------------------------------------------

const ALL_CATEGORIES = ["all", "release", "deep-dive", "announcement", "tutorial"] as const;

export default function BlogPage() {
  const searchQuery = state("");
  const activeCategory = state<string>("all");

  const filteredPosts = compute(() => {
    const posts = getAllPosts();
    const q = searchQuery.value.toLowerCase().trim();
    const cat = activeCategory.value;

    return posts.filter((post) => {
      const matchesCategory = cat === "all" || post.category === cat;
      const matchesSearch =
        !q || post.title.toLowerCase().includes(q) || post.excerpt.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  });

  function handleSearchInput(e: Event) {
    searchQuery.value = (e.target as HTMLInputElement).value;
  }

  function setCategoryAll() {
    activeCategory.value = "all";
  }
  function setCategoryRelease() {
    activeCategory.value = "release";
  }
  function setCategoryDeepDive() {
    activeCategory.value = "deep-dive";
  }
  function setCategoryAnnouncement() {
    activeCategory.value = "announcement";
  }
  function setCategoryTutorial() {
    activeCategory.value = "tutorial";
  }

  const CATEGORY_HANDLERS: Record<string, () => void> = {
    all: setCategoryAll,
    release: setCategoryRelease,
    "deep-dive": setCategoryDeepDive,
    announcement: setCategoryAnnouncement,
    tutorial: setCategoryTutorial,
  };

  return (
    <div style={{ maxWidth: "72rem", margin: "0 auto", padding: "4rem 1.5rem" }}>
      {/* Header */}
      <h1
        style={{
          fontSize: "2.5rem",
          fontWeight: 800,
          letterSpacing: "-0.04em",
          color: "#f1f5f9",
          marginBottom: "0.75rem",
        }}
      >
        Blog
      </h1>
      <p
        style={{
          fontSize: "1.125rem",
          color: "#64748b",
          marginBottom: "2rem",
          maxWidth: "40rem",
          lineHeight: 1.7,
        }}
      >
        Framework updates, deep dives, and tutorials from the Fast team.
      </p>

      {/* Search */}
      <div style={{ marginBottom: "1.5rem" }}>
        <input
          type="text"
          placeholder="Search posts..."
          onInput={handleSearchInput}
          style={{
            width: "100%",
            maxWidth: "24rem",
            padding: "0.625rem 1rem",
            borderRadius: "0.5rem",
            border: "1px solid #1e293b",
            background: "#0f172a",
            color: "#e2e8f0",
            fontSize: "0.875rem",
            outline: "none",
          }}
        />
      </div>

      {/* Category filters */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginBottom: "2.5rem",
        }}
      >
        {ALL_CATEGORIES.map((cat) => {
          const label = cat === "all" ? "All" : CATEGORY_LABELS[cat as BlogPost["category"]];
          const color = cat === "all" ? "#94a3b8" : CATEGORY_COLORS[cat as BlogPost["category"]];
          const isActive = compute(() => activeCategory.value === cat);

          return (
            <button
              type="button"
              onClick={CATEGORY_HANDLERS[cat]}
              style={compute(() => ({
                padding: "0.375rem 0.875rem",
                borderRadius: "9999px",
                fontSize: "0.8125rem",
                fontWeight: 600,
                cursor: "pointer",
                border: `1px solid ${isActive.value ? color : "#1e293b"}`,
                background: isActive.value ? `${color}15` : "transparent",
                color: isActive.value ? color : "#64748b",
                transition: "all 0.15s",
              }))}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Post grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
          gap: "1.25rem",
        }}
      >
        {filteredPosts.value.map((post: BlogPost) => (
          <a
            href={`/blog/${post.slug}`}
            style={{
              display: "block",
              padding: "1.5rem",
              borderRadius: "0.75rem",
              background: "#0f172a",
              border: "1px solid #1e293b",
              textDecoration: "none",
              color: "inherit",
              transition: "border-color 0.2s",
            }}
          >
            {/* Category badge + date */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "0.75rem",
              }}
            >
              <span
                style={{
                  padding: "0.2rem 0.6rem",
                  borderRadius: "9999px",
                  fontSize: "0.6875rem",
                  fontWeight: 600,
                  background: `${CATEGORY_COLORS[post.category]}15`,
                  color: CATEGORY_COLORS[post.category],
                  border: `1px solid ${CATEGORY_COLORS[post.category]}33`,
                  letterSpacing: "0.02em",
                }}
              >
                {CATEGORY_LABELS[post.category]}
              </span>
              <span style={{ fontSize: "0.75rem", color: "#475569" }}>{formatDate(post.date)}</span>
            </div>

            {/* Title */}
            <h3
              style={{
                fontSize: "1.125rem",
                fontWeight: 600,
                color: "#f1f5f9",
                margin: "0 0 0.5rem 0",
                lineHeight: 1.4,
              }}
            >
              {post.title}
            </h3>

            {/* Excerpt */}
            <p
              style={{
                fontSize: "0.875rem",
                color: "#94a3b8",
                lineHeight: 1.6,
                margin: "0 0 0.75rem 0",
              }}
            >
              {post.excerpt}
            </p>

            {/* Read time */}
            <span style={{ fontSize: "0.75rem", color: "#475569" }}>{post.readTime}</span>
          </a>
        ))}
      </div>

      {/* Empty state */}
      <div
        style={compute(() => ({
          display: filteredPosts.value.length === 0 ? "block" : "none",
          textAlign: "center",
          padding: "3rem 1rem",
          color: "#475569",
          fontSize: "0.875rem",
        }))}
      >
        No posts match your search.
      </div>
    </div>
  );
}
