"""Port the approved visual source to separate native FAST JSX components.

Usage: python3 scripts/import-landing.py /path/to/review-preview/index.html
Requires lxml; no generator dependencies are needed to build the checked-in app.
"""
import html
import json
import re
import sys
from pathlib import Path
from lxml import html as parser

app = Path(__file__).resolve().parent.parent
root = parser.document_fromstring(Path(sys.argv[1]).read_text())
routes = app / "routes"
styles = "\n".join(x.text or "" for x in root.xpath("//style"))
(routes / "global.css").write_text(styles.strip() + "\n")
void_tags = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
case = {n.lower(): n for n in ["viewBox", "preserveAspectRatio", "gradientUnits", "pathLength", "gradientTransform"]}
repo_docs = "https://github.com/tusharjain3105/fast/blob/main/docs/"

def mapped_href(raw, shared):
    if raw.startswith(repo_docs):
        return "/docs/" + re.sub(r"(?:/index)?\.mdx?(?=#|$)", "", raw.removeprefix(repo_docs))
    if raw == "https://github.com/tusharjain3105/fast/tree/main/docs":
        return "/docs"
    if raw.startswith("#") and shared:
        return "/" if raw == "#top" else "/" + raw
    return raw

def jsx_text(s):
    if not s:
        return ""
    s = re.sub(r"\s+", " ", s) if "\n" in s else s
    if s.strip() == "":
        return " " if s and "\n" not in s else ""
    return "{" + json.dumps(s, ensure_ascii=False) + "}"

def jsx(n, shared=False, pre=False):
    if not isinstance(n.tag, str):
        return ""
    attrs = []
    for key, raw in n.attrib.items():
        name = case.get(key, key)
        value = mapped_href(raw, shared) if key == "href" else raw
        attrs.append(f" {name}={{{json.dumps(value, ensure_ascii=False)}}}")
    opening = "<" + n.tag + "".join(attrs)
    if n.tag in void_tags:
        return opening + " />"
    pre = pre or n.tag == "pre"
    text_fn = lambda s: ("{" + json.dumps(s, ensure_ascii=False) + "}" if s else "") if pre else jsx_text(s)
    children = text_fn(n.text) + "".join(jsx(c, shared, pre) + text_fn(c.tail) for c in n)
    return opening + ">" + children + "</" + n.tag + ">"

def component(name, n, shared=False):
    return f"export function {name}() {{\n  return (\n    {jsx(n, shared)}\n  );\n}}\n"

header = root.xpath("//body/nav")[0]
action_groups = header.xpath("./div")
assert len(action_groups) == 1
docs = parser.fragment_fromstring('<a href="/docs">Docs</a>')
action_groups[0].insert(1, docs)
footer = root.xpath("//body/footer")[0]
main = root.xpath("//body/main")[0]
parts = []
for i, section in enumerate(main):
    if section.tag != "section":
        continue
    name = {
        "framework": "Framework",
        "example": "AppExample",
        "studio": "Studio",
        "compare": "Comparison",
    }.get(section.get("id"), "Hero" if i == 0 else "UseCases")
    parts.append((name, section))
components = [component("Header", header, True), component("Footer", footer, True)]
components.extend(component(name, section) for name, section in parts)
(routes / "_landing.tsx").write_text("\n".join(components))
selectors = ", ".join(name for name, _ in parts)
body = "\n".join(f"      <{name} />" for name, _ in parts)
(routes / "index.tsx").write_text(f'''import {{ {selectors} }} from "./_landing";

// This route renders at request time using the FAST server.
export const renderMode = "ssr";

export default function Landing() {{
  return (
    <main id="top">
{body}
    </main>
  );
}}
''')
print("Generated shared FAST navigation, footer and native landing components:", selectors)
