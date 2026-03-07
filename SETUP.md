# Fast Project Setup

This guide explains how to set up and develop Fast applications within this monorepo.

## ⚡ Creating a New App

Since you are working in the monorepo, the `create-fast` package is available locally. Use the direct path to the scaffolding script to create a new application.

### 1. Scaffold the App
Run this from the `apps/` directory to create a new app:

```bash
cd apps
bun ../packages/create-fast/index.ts my-new-app
```

### 2. Install Dependencies
Enter your new app directory and install dependencies.

```bash
cd my-new-app
bun install
```

### 3. Start Development
Launch the development server:

```bash
bun dev
```

or

```bash
bun run ../packages/cli/src/index.ts dev
```

## 🛠️ Development Commands

| Command | Description |
| :--- | :--- |
| `bun dev` | Start development server with Fast Studio |
| `bun build` | Create a production build |
| `bun start` | Run the production build |

## 📁 Project Structure

A typical Fast app structure:
- `pages/`: File-based routing (e.g., `page.tsx`, `layout.tsx`)
- `components/`: Reusable TSX components
- `package.json`: Project configuration and scripts
