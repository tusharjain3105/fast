# PRD-40: Fast Website — Project Setup & Layout

## Goal
Scaffold the `apps/website` application with Tailwind CSS v4, dark-mode root layout, responsive navigation, and Ctrl+K search modal shell.

## Requirements
- New app in `apps/website/` using the same conventions as `apps/rendering-playground/`
- Tailwind CSS v4 via PostCSS, served from `server.ts` at `/global.css`
- Dark-mode-first design (slate/zinc palette)
- Root layout with: logo, nav links (Home, Docs, Examples, Compare), Ctrl+K trigger
- Responsive: mobile hamburger menu, desktop horizontal nav
- Ctrl+K search modal (empty shell — content wired in PRD-42)
- Footer with framework links
