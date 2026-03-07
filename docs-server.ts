import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { serve } from "bun";

const DOCS_DIR = join(import.meta.dir, "docs");
const PORT = 3000;

interface DocItem {
  name: string;
  type: "dir" | "file";
  path: string;
  children?: DocItem[];
}

async function getDocsTree(dir: string, prefix = ""): Promise<DocItem[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const tree = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    const relativePath = join(prefix, entry.name);

    if (entry.isDirectory()) {
      tree.push({
        name: entry.name,
        type: "dir",
        path: relativePath,
        children: await getDocsTree(fullPath, relativePath),
      } satisfies DocItem);
    } else if (entry.name.endsWith(".mdx")) {
      tree.push({
        name: entry.name.replace(".mdx", ""),
        type: "file",
        path: relativePath,
      } satisfies DocItem);
    }
  }
  return tree.sort((a, b) => {
    // Keep Introduction first
    if (a.name === "introduction") return -1;
    if (b.name === "introduction") return 1;
    // Keep Getting Started early
    if (a.name === "getting-started") return -1;
    if (b.name === "getting-started") return 1;
    return a.name.localeCompare(b.name);
  });
}

function renderSidebar(tree: DocItem[], currentPath: string): string {
  let html = "<ul>";
  for (const item of tree) {
    if (item.type === "dir" && item.children) {
      html += `<li><strong>${item.name.replace("-", " ").toUpperCase()}</strong>${renderSidebar(item.children, currentPath)}</li>`;
    } else {
      const active = currentPath === item.path ? 'class="active"' : "";
      html += `<li><a href="/${item.path}" ${active}>${item.name.replace("-", " ")}</a></li>`;
    }
  }
  html += "</ul>";
  return html;
}

serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    let path = url.pathname.slice(1);

    if (path === "" || path === "/") path = "introduction.mdx";
    if (!path.endsWith(".mdx")) path += ".mdx";

    try {
      const filePath = join(DOCS_DIR, path);
      const content = await readFile(filePath, "utf-8");
      const tree = await getDocsTree(DOCS_DIR);
      const sidebar = renderSidebar(tree, path);

      const html = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Fast Documentation</title>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/themes/prism-tomorrow.min.css">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
    <style>
        :root {
            --bg: #0b0e14;
            --sidebar-bg: #11151c;
            --text: #e2e8f0;
            --text-muted: #94a3b8;
            --accent: #a78bfa;
            --border: #1f2937;
            --code-bg: #11151c;
        }
        body {
            margin: 0;
            font-family: 'Inter', sans-serif;
            background: var(--bg);
            color: var(--text);
            display: flex;
            height: 100vh;
            overflow: hidden;
        }
        aside {
            width: 280px;
            background: var(--sidebar-bg);
            border-right: 1px solid var(--border);
            padding: 2rem 1.5rem;
            overflow-y: auto;
        }
        aside h1 {
            font-size: 1.25rem;
            font-weight: 700;
            margin-bottom: 2.5rem;
            color: var(--text);
            display: flex;
            align-items: center;
            gap: 0.75rem;
            letter-spacing: 0.1em;
        }
        aside h1::before {
            content: '';
            display: block;
            width: 12px;
            height: 12px;
            background: var(--accent);
            border-radius: 2px;
            transform: rotate(45deg);
        }
        nav ul {
            list-style: none;
            padding: 0;
            margin: 0;
        }
        nav li {
            margin-bottom: 0.5rem;
        }
        nav strong {
            display: block;
            font-size: 0.75rem;
            color: var(--text-muted);
            margin-top: 1.5rem;
            margin-bottom: 0.5rem;
            letter-spacing: 0.05em;
        }
        nav a {
            color: var(--text-muted);
            text-decoration: none;
            font-size: 0.9375rem;
            transition: all 0.2s;
            display: block;
            padding: 0.25rem 0;
            text-transform: capitalize;
        }
        nav a:hover, nav a.active {
            color: var(--accent);
        }
        nav a.active {
            font-weight: 600;
        }
        main {
            flex: 1;
            padding: 3rem 5rem;
            overflow-y: auto;
            line-height: 1.6;
        }
        .container {
            max-width: 800px;
            margin: 0 auto;
        }
        h1, h2, h3 { color: var(--text); margin-top: 2.5rem; }
        h1 { font-size: 2.5rem; margin-top: 0; }
        p { margin-bottom: 1.5rem; color: #cbd5e1; }
        code { font-family: 'JetBrains Mono', monospace; font-size: 0.9em; }
        pre { 
            background: var(--code-bg) !important; 
            padding: 1.5rem !important; 
            border-radius: 0.75rem; 
            border: 1px solid var(--border);
            margin: 2rem 0;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin: 2rem 0;
        }
        th, td {
            text-align: left;
            padding: 0.75rem;
            border-bottom: 1px solid var(--border);
        }
        th { color: var(--accent); font-size: 0.875rem; text-transform: uppercase; }
        .active-marker {
            color: var(--accent);
            margin-right: 0.5rem;
        }
    </style>
</head>
<body>
    <aside>
        <h1>FAST</h1>
        <nav>${sidebar}</nav>
    </aside>
    <main>
        <div class="container" id="content">
            <!-- Loading -->
        </div>
    </main>

    <script src="https://cdnjs.cloudflare.com/ajax/libs/marked/4.3.0/marked.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/prism.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/components/prism-typescript.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/components/prism-tsx.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/components/prism-bash.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/components/prism-json.min.js"></script>

    <script>
        const rawContent = ${JSON.stringify(content)};
        document.getElementById('content').innerHTML = marked.parse(rawContent);
        Prism.highlightAll();
    </script>
</body>
</html>
      `;
      return new Response(html, { headers: { "Content-Type": "text/html" } });
    } catch {
      return new Response("Not Found", { status: 404 });
    }
  },
});

console.log(`Documentation server running at http://localhost:${PORT}`);
