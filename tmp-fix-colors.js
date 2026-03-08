const fs = require("fs");
const path = require("path");

const filePath = path.join(__dirname, "apps/website/pages/docs/page.tsx");
let content = fs.readFileSync(filePath, "utf8");

const replacements = [
  // #cbd5e1 (text body)
  { from: /"#cbd5e1"/g, to: 'themeStore.dark ? "#cbd5e1" : "#334155"' },
  // #1e293b (borders, dark backgrounds)
  { from: /"#1e293b"/g, to: 'themeStore.dark ? "#1e293b" : "#e2e8f0"' },
  {
    from: /"1px solid rgba\(30,41,59,0.5\)"/g,
    to: 'themeStore.dark ? "1px solid rgba(30,41,59,0.5)" : "1px solid rgba(226,232,240,0.8)"',
  },
  {
    from: /"rgba\(30,41,59,0.5\)"/g,
    to: 'themeStore.dark ? "rgba(30,41,59,0.5)" : "rgba(226,232,240,0.8)"',
  },
  // #e2e8f0 (light text)
  { from: /"#e2e8f0"/g, to: 'themeStore.dark ? "#e2e8f0" : "#1e293b"' },
  // #94a3b8 (muted text)
  { from: /"#94a3b8"/g, to: 'themeStore.dark ? "#94a3b8" : "#475569"' },
  // #f1f5f9 (headings)
  { from: /"#f1f5f9"/g, to: 'themeStore.dark ? "#f1f5f9" : "#0f172a"' },
  // #7dd3fc (sky text)
  { from: /"#7dd3fc"/g, to: 'themeStore.dark ? "#7dd3fc" : "#0284c7"' },
  {
    from: /"rgba\(56,189,248,0.1\)"/g,
    to: 'themeStore.dark ? "rgba(56,189,248,0.1)" : "rgba(56,189,248,0.15)"',
  },
  {
    from: /"rgba\(56,189,248,0.08\)"/g,
    to: 'themeStore.dark ? "rgba(56,189,248,0.08)" : "rgba(56,189,248,0.15)"',
  },
  // #0f172a (card backgrounds)
  { from: /"#0f172a"/g, to: 'themeStore.dark ? "#0f172a" : "#ffffff"' },
  // #38bdf8 (sky borders/headings)
  { from: /"#38bdf8"/g, to: 'themeStore.dark ? "#38bdf8" : "#0ea5e9"' },
];

for (const { from, to } of replacements) {
  content = content.replace(from, to);
}

// Ensure themeStore is imported
if (!content.includes("import { themeStore }")) {
  content = content.replace(
    'import { state } from "@fast/core";',
    'import { state } from "@fast/core";\nimport { themeStore } from "../theme";',
  );
}

fs.writeFileSync(filePath, content, "utf8");
console.log("Fixed colors in docs/page.tsx");
