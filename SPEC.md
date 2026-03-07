# Fast Documentation Web App Specification

## Overview
The goal is to replace the current `docs-server.ts` with a fully-featured Documentation Web App built entirely on the `Fast` framework (`fast js`). This will showcase `Fast`'s SSR capabilities, file-based routing, and component architecture while providing a beautiful, modern interface for reading the framework's documentation.

## Core Requirements
- **Location:** The app will reside in `apps/docs` and will be added to the monorepo's workspaces.
- **Framework:** Must use `@fast/core` and the `Fast` development server (`@fast/cli`).
- **Content:** Serve the existing `.mdx` documentation from the root `docs/` folder.
- **Routing:** 
  - File-based routing using `pages/` structure.
  - A catch-all route `pages/[...slug]/page.tsx` to handle dynamic doc pages.
  - Server-side fetching (`query()` or direct server code) to read markdown files and parse them using `marked` and `prismjs`.
- **Layout:** A persistent sidebar (`pages/layout.tsx`) with dynamic navigation based on the directory structure of the `docs/` folder.

## User Interface Guidelines
- Modern, fast, and responsive.
- Matches the elegant UI presented in `docs-server.ts` but implemented as reusable TSX components (e.g., `<Sidebar>`, `<DocViewer>`, `<CodeBlock>`).
- Dark mode primary theme suitable for developer documentation.

## Technical Architecture
1. **Monorepo Setup:** Add `"apps/*"` to `package.json` workspaces.
2. **Scaffolding:** Emulate `examples/my-app` configuration in `apps/docs`.
3. **Data Loading:** Use standard Node `fs/promises` in server-side components/routes to parse the docs tree.
4. **Markdown Rendering:** Integrate `marked` and `prismjs` natively in the browser or render HTML on the server.
