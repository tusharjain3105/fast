import { store } from "@fast/core";

export const blogs = [
  {
    slug: "getting-started",
    title: "Getting Started with Fast",
    date: "October 10, 2026",
    excerpt: "Learn how to build lighting fast, reactive apps with zero virtual DOM overhead.",
    content:
      "Fast is a modern framework built for speed. It uses fine-grained reactivity via signals, meaning when state changes, only the exact DOM nodes that depend on that state are updated. No virtual DOM diffing required! Welcome to the future of web development.",
  },
  {
    slug: "why-signals",
    title: "Why Signals?",
    date: "October 12, 2026",
    excerpt: "Fine-grained reactivity is taking over the frontend world. Here is why.",
    content:
      "Signals provide a way to express state that automatically tracks dependencies. When a signal is read inside a computed function or DOM binding, it's tracked. When the signal updates, only those specific dependencies re-run. This makes applications incredibly fast and predictable.",
  },
  {
    slug: "building-spa",
    title: "Building a SPA",
    date: "October 15, 2026",
    excerpt:
      "How to use Outlets and layouts to create a seamless Single Page Application experience.",
    content:
      "With the built-in Outlet component, Fast makes it easy to build SPAs. The router intercepts link clicks, fetches the new page component, and swaps it directly into the DOM while keeping the layout intact. This results in instant navigation with zero page reloads.",
  },
];

export const globalState = store({
  likes: {
    "getting-started": 42,
    "why-signals": 128,
    "building-spa": 85,
  },
  ratings: {
    "getting-started": 4.8,
    "why-signals": 4.9,
    "building-spa": 4.7,
  },
} as Record<string, Record<string, number>>);
