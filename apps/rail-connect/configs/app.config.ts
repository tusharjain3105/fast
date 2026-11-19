export const appConfig = {
  brand: {
    name: "rail-connect",
    tagline: "Every way to get there by train",
  },
  locale: "en-IN",
  timezone: "Asia/Kolkata",
  nav: {
    main: [
      { label: "Search", href: "/" },
      { label: "Plan a trip", href: "/plan" },
      { label: "PNR status", href: "/pnr" },
      { label: "Running status", href: "/live" },
    ],
    footer: [
      { label: "About", href: "/about" },
      { label: "Data sources", href: "/about#data" },
    ],
  },
} as const;
