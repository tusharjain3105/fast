// Approved and not shipped. Each links its PRD, so "soon" is a plan someone can read.
export interface SoonItem {
  prd: number;
  title: string;
  what: string;
  href: string;
}

export const SOON: SoonItem[] = [
  {
    prd: 49,
    title: "Forms without JavaScript",
    what: "form() posts a real form, so it still submits with scripts off or broken.",
    href: "prds/prd-49-form-progressive-enhancement/prd.md",
  },
  {
    prd: 139,
    title: "Shared queries",
    what: "Two query() calls with the same key share one request and one result.",
    href: "prds/prd-139-shared-queries/prd.md",
  },
  {
    prd: 140,
    title: "Persisted state",
    what: "state() and store() survive a reload, read by the server so nothing flashes.",
    href: "prds/prd-140-persisted-state/prd.md",
  },
  {
    prd: 141,
    title: "Cleanup on unmount",
    what: "Queries, sockets and effects made while rendering stop when their part of the page goes.",
    href: "prds/prd-141-cleanup-on-unmount/prd.md",
  },
  {
    prd: 129,
    title: "Typed env",
    what: "Environment variables typed, checked at startup and listed in .env.example.",
    href: "prds/prd-129-typed-env/prd.md",
  },
  {
    prd: 127,
    title: "SEO defaults",
    what: "Meta tags, a sitemap and robots.txt from one config block.",
    href: "prds/prd-127-seo-defaults/prd.md",
  },
  {
    prd: 128,
    title: "Web manifest",
    what: "A new app is installable, with a full icon set.",
    href: "prds/prd-128-web-manifest/prd.md",
  },
  {
    prd: 130,
    title: "Deploy kit",
    what: "A Dockerfile, a health endpoint and a CI check in every new app.",
    href: "prds/prd-130-deploy-kit/prd.md",
  },
  {
    prd: 78,
    title: "Request boundary",
    what: "Forged forms, oversized bodies and leaking errors refused by default.",
    href: "prds/prd-78-request-boundary/prd.md",
  },
];
