"""Copy the repo's docs to native FAST Markdown routes and rebase repository links."""
import collections
import json
import posixpath
import re
from pathlib import Path, PurePosixPath

app = Path(__file__).resolve().parent.parent
repo = app.parent.parent
source = repo / "docs"
dest = app / "routes" / "docs"
paths = sorted(path.relative_to(source).as_posix() for path in source.rglob("*") if path.is_file())
paths = [path for path in paths if PurePosixPath(path).suffix in (".md", ".mdx")]
routes = {
    path: "/docs/" + re.sub(r"(?:/index)?\.mdx?$", "", path)
    for path in paths
}
routes["README.md"] = "/docs/reference"
groups = collections.defaultdict(list)
outside = set()
missing = set()
source_url = "https://github.com/tusharjain3105/fast/blob/main/"
link = re.compile(r"(\]\(<?)([^\s>()]+)(>?)(?=\)|\s+\")")
ref_link = re.compile(r"^( {0,3}\[[^\]]+\]:[ \t]*<?)([^\s>]+)(>?)")
inline_code = re.compile(r"(`+[^`]+`+)")

def convert_href(raw, path):
    if re.match(r"^(?:https?:|mailto:|#|//)", raw):
        return raw
    name, hashmark, anchor = raw.partition("#")
    target = posixpath.normpath(posixpath.join(posixpath.dirname(path), name))
    target = {
        "rendering/ppr.mdx": "rendering/isr-ppr-static.mdx",
        "data/session.mdx": "data/auth-and-session.mdx",
    }.get(target, target)
    if target in routes:
        return routes[target] + (hashmark + anchor)
    repo_path = posixpath.normpath(posixpath.join("docs", target))
    if not (repo / repo_path).exists():
        missing.add((path, raw))
        # Retain the upstream document itself rather than fabricate a local target.
        return source_url + "docs/" + path
    outside.add(repo_path)
    return source_url + repo_path + (hashmark + anchor)

def rewrite(text, path):
    lines = []
    fence = None
    for line in text.splitlines():
        marker = re.match(r"^\s{0,3}(`{3,}|~{3,})", line)
        if fence:
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence):
                fence = None
            lines.append(line)
            continue
        if marker:
            fence = marker[1]
            lines.append(line)
            continue
        def replace(m):
            return m[1] + convert_href(m[2], path) + m[3]
        bits = inline_code.split(line)
        line = "".join(link.sub(replace, part) if idx % 2 == 0 else part for idx, part in enumerate(bits))
        lines.append(ref_link.sub(replace, line))
    return "\n".join(lines) + "\n"

def write_doc(text, title, route):
    name = route.removeprefix("/docs/")
    path = dest / (name + ("/index.md" if name == "getting-started" else ".md"))
    path.parent.mkdir(parents=True, exist_ok=True)
    assert not text.startswith("---\n"), f"Handle existing frontmatter before rewriting {title}"
    path.write_text("---\ntitle: " + json.dumps(title, ensure_ascii=False) + "\n---\n\n" + text)

for path in paths:
    text = (source / path).read_text()
    title_match = re.search(r"^# (.*)$", text, re.MULTILINE)
    assert title_match, path
    title = title_match[1].replace("`", "")
    route = routes[path]
    write_doc(rewrite(text, path), title, route)
    group = path.split("/")[0] if "/" in path else "start"
    keywords = {
        "server/flows.mdx": "durable workflows approvals timers reminders retries jobs",
        "data/database.mdx": "SQLite migrations ORM schema Postgres",
        "data/auth-and-session.mdx": "sign up login passwords cookies guards",
        "rendering/modes-and-hydration.mdx": "SSR CSR SSG server-side rendering",
        "rendering/isr-ppr-static.mdx": "SSR SSG ISR PPR prerender cache revalidate",
        "realtime/realtime.mdx": "websocket sse eventsource",
    }.get(path, "")
    groups[group].append({"title": title, "href": route, "keywords": keywords})
elysia = """# FAST compared with ElysiaJS

FAST is a full application stack. ElysiaJS is a TypeScript backend framework. Their useful overlap is at the server boundary: receiving a request, validating it, and returning a response.

| Area | FAST | ElysiaJS |
|---|---|---|
| Main unit | An application with routes, layouts, UI state and server functions | An API with routes, request/response schemas and lifecycle hooks |
| Types and validation | Runtime validators on server functions and typed application data | Schema validation, inference and typed API tools |
| UI | FAST JSX, fine-grained state and static or server rendering | Use your own UI stack or serve content from the API |
| Data and workflow | First-party typed SQLite, sessions and durable flows | Choose the libraries and plugins that fit the API |

Start with [FAST server functions](/docs/server/server-functions) or verify the backend API scope in [ElysiaJS's documentation](https://elysiajs.com/). This is a comparison of scope, not measured performance.
"""
write_doc(elysia, "FAST compared with ElysiaJS", "/docs/compare/elysia")
groups["compare"].append({"title": "FAST compared with ElysiaJS", "href": "/docs/compare/elysia", "keywords": "backend API types schema"})

labels = {
    "start": "Overview", "getting-started": "Getting started", "concepts": "Core concepts",
    "reactivity": "Reactivity", "components": "Components", "events": "Events",
    "routing": "Routing", "rendering": "Rendering", "realtime": "Real time", "server": "Server",
    "security": "Security", "data": "Data and auth", "studio": "FAST Studio", "tooling": "Tooling",
    "design": "Design notes", "compare": "Framework comparisons",
}
assert set(labels) == set(groups), set(labels) ^ set(groups)
catalog = [
    {"id": key, "label": label, "pages": groups[key]}
    for key, label in labels.items()
]
(dest / "_catalog.ts").write_text(
    "// Generated by scripts/sync-docs.py from the repository docs.\nexport const groups = "
    + json.dumps(catalog, ensure_ascii=False, indent=2) + ";\n"
)
print(f"Imported {len(paths)} source docs plus the ElysiaJS comparison; {len(outside)} linked repo files.")
for path, raw in sorted(missing):
    print(f"Unresolved inherited link kept at upstream source: {path} {raw}")
