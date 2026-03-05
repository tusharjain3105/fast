import { compute } from "@fast/core";
import { blogs, globalState } from "../../store";

export default function BlogsList() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      <div style={{ borderBottom: "1px solid #e2e8f0", paddingBottom: "1rem" }}>
        <h1 style={{ fontSize: "2.5rem", color: "#0f172a", margin: "0" }}>📚 Latest Blogs</h1>
        <p style={{ fontSize: "1.1rem", color: "#64748b", margin: "0.5rem 0 0 0" }}>
          Explore our thoughts on web performance and reactivity.
        </p>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        {blogs.map((blog) => {
          // Compute derived strings for each blog from global state
          const likesCount = compute(() => globalState.likes[blog.slug] || 0);
          const ratingValue = compute(() => globalState.ratings[blog.slug] || 0);

          return (
            <a
              href={`/blogs/${blog.slug}`}
              key={blog.slug}
              style={{
                display: "block",
                padding: "1.5rem",
                background: "white",
                borderRadius: "0.75rem",
                border: "1px solid #e2e8f0",
                textDecoration: "none",
                color: "inherit",
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              <h2 style={{ margin: "0 0 0.5rem 0", fontSize: "1.5rem", color: "#0f172a" }}>
                {blog.title}
              </h2>
              <div
                style={{
                  display: "flex",
                  gap: "1rem",
                  fontSize: "0.85rem",
                  color: "#94a3b8",
                  marginBottom: "1rem",
                }}
              >
                <span>📅 {blog.date}</span>
                <span>❤️ {likesCount} likes</span>
                <span>⭐ {ratingValue} / 5</span>
              </div>
              <p style={{ margin: "0", color: "#475569", lineHeight: "1.5" }}>{blog.excerpt}</p>
              <div
                style={{
                  marginTop: "1rem",
                  color: "#38bdf8",
                  fontWeight: "600",
                  fontSize: "0.9rem",
                }}
              >
                Read more →
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
}
