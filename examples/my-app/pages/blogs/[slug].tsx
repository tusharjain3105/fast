import { compute } from "@fast/core";
import { blogs, globalState } from "../../store";

export default function BlogPost(params: { slug?: string }) {
  const blog = blogs.find((b) => b.slug === params.slug);

  if (!blog) {
    return (
      <div style={{ textAlign: "center", padding: "4rem 0" }}>
        <h1 style={{ fontSize: "2rem", color: "#ef4444" }}>Post Not Found</h1>
        <p style={{ color: "#64748b" }}>We could not find the blog post you are looking for.</p>
        <a href="/blogs" style={{ color: "#38bdf8", textDecoration: "none" }}>
          ← Back to Blogs
        </a>
      </div>
    );
  }

  const slug = blog.slug;
  const likesCount = compute(() => globalState.likes[slug] || 0);
  const ratingValue = compute(() => (globalState.ratings[slug] || 0).toFixed(1));

  function handleLike() {
    globalState.likes[slug] = (globalState.likes[slug] || 0) + 1;
  }

  function handleRate(increment: number) {
    const current = globalState.ratings[slug] || 0;
    let next = current + increment;
    if (next > 5) next = 5;
    if (next < 1) next = 1;
    // Fast's global state proxy handles floating point assignments perfectly
    globalState.ratings[slug] = Number.parseFloat(next.toFixed(1));
  }

  return (
    <article style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      <a
        href="/blogs"
        style={{
          color: "#64748b",
          textDecoration: "none",
          display: "inline-block",
          fontSize: "0.95rem",
        }}
      >
        ← Back to all posts
      </a>

      <div>
        <h1
          style={{
            fontSize: "3rem",
            margin: "0 0 0.5rem 0",
            color: "#0f172a",
            letterSpacing: "-0.02em",
          }}
        >
          {blog.title}
        </h1>
        <p style={{ margin: "0", color: "#94a3b8" }}>Published on {blog.date}</p>
      </div>

      <div style={{ fontSize: "1.1rem", lineHeight: "1.8", color: "#334155" }}>{blog.content}</div>

      <div
        style={{
          marginTop: "2rem",
          padding: "2rem",
          background: "#f8fafc",
          borderRadius: "1rem",
          border: "1px solid #e2e8f0",
          display: "flex",
          flexWrap: "wrap",
          gap: "2rem",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <button
            type="button"
            onClick={handleLike}
            style={{
              padding: "0.5rem 1rem",
              background: "#ef4444",
              color: "white",
              border: "none",
              borderRadius: "9999px",
              cursor: "pointer",
              fontWeight: "600",
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <span>❤️ Like Post</span>
          </button>
          <span style={{ fontSize: "1.25rem", color: "#475569", fontWeight: "bold" }}>
            {likesCount}{" "}
            <span style={{ fontSize: "0.9rem", color: "#94a3b8", fontWeight: "normal" }}>
              likes
            </span>
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <div style={{ display: "flex", gap: "0.25rem" }}>
            <button
              type="button"
              onClick={() => handleRate(-0.5)}
              style={{
                padding: "0.5rem",
                background: "#e2e8f0",
                color: "#475569",
                border: "none",
                borderRadius: "0.375rem",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              -
            </button>
            <button
              type="button"
              onClick={() => handleRate(0.5)}
              style={{
                padding: "0.5rem",
                background: "#e2e8f0",
                color: "#475569",
                border: "none",
                borderRadius: "0.375rem",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              +
            </button>
          </div>
          <span style={{ fontSize: "1.25rem", color: "#f59e0b", fontWeight: "bold" }}>
            ⭐ {ratingValue}{" "}
            <span style={{ fontSize: "0.9rem", color: "#94a3b8", fontWeight: "normal" }}>/ 5</span>
          </span>
        </div>
      </div>
    </article>
  );
}
