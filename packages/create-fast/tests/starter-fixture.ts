// Builds a starter directory the way apps/starters/<name> looks, including the
// files a copy must leave behind.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface StarterMeta {
  name: string;
  title: string;
  description: string;
  kind: "tutorial" | "template";
  nextSteps: string[];
}

export function writeStarter(root: string, name: string, meta: Partial<StarterMeta> = {}): string {
  const dir = join(root, name);
  const files: Record<string, string> = {
    "starter.json": JSON.stringify({
      name,
      title: `Title ${name}`,
      description: `Description ${name}`,
      kind: "template",
      nextSteps: ["bun run db:migrate"],
      ...meta,
    }),
    "package.json": JSON.stringify({
      name: `starter-${name}`,
      private: true,
      type: "module",
      scripts: { dev: "fast dev", "db:migrate": "fast db:migrate" },
      dependencies: {
        "@fast/core": "workspace:*",
        "@fast/compiler": "workspace:*",
        "@fast/cli": "workspace:*",
        "@fast/session": "workspace:*",
      },
      devDependencies: { typescript: "latest" },
    }),
    "README.md": `# starter-${name}\n\nWhat this starter shows.\n`,
    "routes/index.tsx": "export default function Home() { return <h1>Home</h1>; }\n",
    ".gitignore": "node_modules\n.env\n*.db\n",
    ".env.example": "SESSION_SECRET=\n",
    ".env": "SESSION_SECRET=local-secret\n",
    "db/app.db": "sqlite",
    "db/app.db-wal": "wal",
    "db/seed.ts": "export {};\n",
    "e2e/flow.spec.ts": "// e2e\n",
    "playwright.config.ts": "export default {};\n",
    "test-results/x.txt": "x",
    "node_modules/x/index.js": "x",
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}
