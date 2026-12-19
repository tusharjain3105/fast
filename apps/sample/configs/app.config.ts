const appConfig = {
  brand: {
    name: "ShopKart",
    url: "https://shopkart.com",
    tagline: "Curated Indian Heritage & Artisanal Crafts",
    supportEmail: "support@shopkart.com",
    socials: {
      instagram: "https://instagram.com/shopkart",
      twitter: "https://twitter.com/shopkart",
    },
  },

  i18n: {
    defaultLocale: "en-IN",
    supportedLocales: ["en-IN", "hi-IN"],
    defaultCurrency: "INR",
    timezone: "Asia/Kolkata",
  },

  api: {
    baseUrl: "http://localhost:3000/api",
    timeoutMs: 10000,
    retries: 3,
    endpoints: {
      products: "/products",
      cart: "/cart",
      checkout: "/checkout/initiate",
      artisans: "/artisans",
    },
  },

  features: {
    enableGuestCheckout: true,
    enableCryptoPayment: false,
    showStockQuantity: true,
    betaWishlistSharing: false, // Feature flag for A/B testing
  },

  ui: {
    itemsPerPage: 24,
    toastDurationMs: 4000,
    theme: {
      default: "light",
      options: ["light", "dark", "system"],
    },
  },

  seo: {
    defaultTitle: "ShopKart | Authentic Artisanal Crafts",
    titleTemplate: "%s | ShopKart",
    defaultDescription:
      "Discover authentic handwoven textiles, pottery, and jewelry directly from the artisans.",
    openGraph: {
      type: "website",
      site_name: "ShopKart",
    },
  },

  navs: {
    main: [
      { label: "Home", href: "/", isExternal: false },
      {
        label: "Explore",
        href: "/explore",
        isExternal: false,
        subitems: [
          { label: "Handwoven Textiles", href: "/explore?category=textiles" },
          { label: "Artisanal Pottery", href: "/explore?category=pottery" },
          { label: "Traditional Jewelry", href: "/explore?category=jewelry" },
        ],
      },
      { label: "Artisans", href: "/artisans", isExternal: false },
    ],
    legal: [
      { label: "Terms of Service", href: "/terms", isExternal: false },
      { label: "Privacy Policy", href: "/privacy", isExternal: false },
      { label: "Shipping & Returns", href: "/shipping-policy", isExternal: false },
    ],
  },
} as const;

// Extracting strictly inferred types for your framework's router and state managers
export type AppConfig = typeof appConfig;
export type NavItem = AppConfig["navs"]["main"][number];
export type FeatureFlags = keyof AppConfig["features"];
export type ApiEndpoints = keyof AppConfig["api"]["endpoints"];

export default appConfig;
