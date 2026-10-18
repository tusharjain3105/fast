import { CATEGORY_COLORS, CATEGORY_LABELS, formatDate, getPostBySlug } from "../data";

// ---------------------------------------------------------------------------
// Blog detail page — /blog/:slug
// ---------------------------------------------------------------------------

export const title = (params: { slug: string }): string =>
  getPostBySlug(params.slug)?.title ?? "Post not found";

export default function BlogPostPage({ slug }: { slug: string }) {
  const post = getPostBySlug(slug);

  if (!post) {
    return (
      <div
        style={{
          maxWidth: "45rem",
          margin: "0 auto",
          padding: "4rem 1.5rem",
          textAlign: "center",
        }}
      >
        <h1
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            color: "#f1f5f9",
            marginBottom: "1rem",
          }}
        >
          Post Not Found
        </h1>
        <p style={{ color: "#64748b", marginBottom: "2rem" }}>
          The blog post you're looking for doesn't exist.
        </p>
        <a
          href="/blog"
          style={{
            color: "#38bdf8",
            textDecoration: "none",
            fontSize: "0.875rem",
            fontWeight: 500,
          }}
        >
          &larr; Back to Blog
        </a>
      </div>
    );
  }

  const categoryColor = CATEGORY_COLORS[post.category];

  return (
    <div style={{ maxWidth: "45rem", margin: "0 auto", padding: "4rem 1.5rem" }}>
      {/* Back link */}
      <a
        href="/blog"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.375rem",
          color: "#64748b",
          textDecoration: "none",
          fontSize: "0.875rem",
          fontWeight: 500,
          marginBottom: "2rem",
          transition: "color 0.15s",
        }}
      >
        <svg
          style={{ width: "1rem", height: "1rem" }}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M15 19l-7-7 7-7"
          />
        </svg>
        Back to Blog
      </a>

      {/* Metadata row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          marginBottom: "1rem",
          flexWrap: "wrap",
        }}
      >
        <span
          style={{
            padding: "0.2rem 0.6rem",
            borderRadius: "9999px",
            fontSize: "0.6875rem",
            fontWeight: 600,
            background: `${categoryColor}15`,
            color: categoryColor,
            border: `1px solid ${categoryColor}33`,
            letterSpacing: "0.02em",
          }}
        >
          {CATEGORY_LABELS[post.category]}
        </span>
        <span style={{ fontSize: "0.8125rem", color: "#475569" }}>{formatDate(post.date)}</span>
        <span style={{ fontSize: "0.8125rem", color: "#475569" }}>&middot;</span>
        <span style={{ fontSize: "0.8125rem", color: "#475569" }}>{post.readTime}</span>
      </div>

      {/* Title */}
      <h1
        style={{
          fontSize: "2.25rem",
          fontWeight: 800,
          letterSpacing: "-0.04em",
          color: "#f1f5f9",
          lineHeight: 1.25,
          marginBottom: "2rem",
        }}
      >
        {post.title}
      </h1>

      {/* Divider */}
      <div
        style={{
          height: "1px",
          background: "#1e293b",
          marginBottom: "2rem",
        }}
      />

      {/* Body */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "1.25rem",
        }}
      >
        {post.content.map((paragraph) => (
          <p
            style={{
              fontSize: "1rem",
              color: "#cbd5e1",
              lineHeight: 1.8,
              margin: 0,
            }}
          >
            {paragraph}
          </p>
        ))}
      </div>

      {/* Bottom nav */}
      <div
        style={{
          marginTop: "3rem",
          paddingTop: "2rem",
          borderTop: "1px solid #1e293b",
        }}
      >
        <a
          href="/blog"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.375rem",
            color: "#38bdf8",
            textDecoration: "none",
            fontSize: "0.875rem",
            fontWeight: 500,
          }}
        >
          <svg
            style={{ width: "1rem", height: "1rem" }}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M15 19l-7-7 7-7"
            />
          </svg>
          All Posts
        </a>
      </div>
    </div>
  );
}
