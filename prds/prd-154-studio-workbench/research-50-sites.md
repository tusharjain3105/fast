# Reality check: 50 popular sites against Studio's onboarding model

2026-11-07. The first proposal asked for one of six application types (full-stack, content site,
dashboard/SPA, API service, realtime, internal tool) and one of six categories. The user asked to
categorise 50 popular sites first. Classified from public knowledge of each product.

Surfaces: P public pages (SEO matters), A signed-in app, I internal or admin, API public API,
RT realtime.

| # | Site | Surfaces | Category | Notable capabilities |
|---|---|---|---|---|
| 1 | Google Search | P | Search/directory | search, ads |
| 2 | YouTube | P A RT | Media streaming | uploads, video, comments, live |
| 3 | Facebook | P A RT | Social network | feed, messaging, notifications |
| 4 | Instagram | A RT | Social network | media uploads, feed, DMs |
| 5 | Wikipedia | P A | Content (wiki) | editing, revisions, i18n |
| 6 | Amazon | P A I | Marketplace | catalog, search, cart, payments, reviews |
| 7 | X | P A RT | Social network | feed, notifications |
| 8 | Reddit | P A | Community | posts, votes, moderation |
| 9 | LinkedIn | P A RT | Social network | profiles, jobs, messaging |
| 10 | Netflix | P A | Media streaming | subscriptions, video |
| 11 | ChatGPT | P A RT | AI app | streaming, chat history, billing |
| 12 | Claude.ai | P A RT | AI app | streaming, files, billing |
| 13 | GitHub | P A API RT | Dev tools SaaS | repos, roles, webhooks |
| 14 | Stack Overflow | P A | Community (Q&A) | votes, reputation, search |
| 15 | Gmail | A RT | Productivity SaaS | inbox, search, notifications |
| 16 | Google Docs | A RT | Productivity SaaS | live collaboration |
| 17 | Notion | P A API RT | Productivity SaaS | collaboration, permissions |
| 18 | Figma | P A RT | Design SaaS | canvas, multiplayer |
| 19 | Slack | P A API RT | Communication SaaS | channels, presence |
| 20 | Discord | P A RT | Community | voice, presence |
| 21 | Zoom | P A RT | Communication SaaS | video, scheduling |
| 22 | Spotify | P A | Media streaming | playback, subscriptions |
| 23 | A Shopify store | P A I | E-commerce (single seller) | cart, payments |
| 24 | eBay | P A I | Marketplace | auctions, payments |
| 25 | Etsy | P A I | Marketplace | sellers, payments, reviews |
| 26 | Airbnb | P A I | Marketplace (booking) | maps, calendar, payments, i18n |
| 27 | Booking.com | P A I | Travel/booking | search, i18n, payments |
| 28 | Uber (web) | P A RT | Marketplace (on-demand) | maps, live location |
| 29 | Stripe Dashboard | A API RT | Fintech SaaS | roles, webhooks |
| 30 | stripe.com and docs | P | Marketing + docs | content, search |
| 31 | PayPal | P A | Fintech | payments, 2FA |
| 32 | A bank's site | P A | Fintech | 2FA, statements |
| 33 | NYTimes | P A | News/media | paywall, subscriptions |
| 34 | BBC | P | News/media | i18n, video |
| 35 | Medium | P A | Publishing platform | editor, paywall |
| 36 | Substack | P A | Publishing platform | newsletters, payments |
| 37 | Twitch | P A RT | Media streaming | live, chat |
| 38 | Canva | P A RT | Design SaaS | editor, uploads |
| 39 | Salesforce | A I API | Business SaaS (CRM) | roles, reports |
| 40 | Google Maps | P A | Utility | maps, search |
| 41 | Weather.com | P | Content + data | location, ads |
| 42 | IMDb | P A | Content database | search, reviews |
| 43 | Duolingo | P A | Education | progress, gamification |
| 44 | Coursera | P A | Education | courses, payments, certificates |
| 45 | Khan Academy | P A | Education | progress, i18n |
| 46 | Zillow | P A | Marketplace (listings) | maps, search |
| 47 | Yelp | P A | Directory/reviews | search, reviews, maps |
| 48 | Next.js docs | P | Docs | search, versioning |
| 49 | Hacker News | P A | Community | votes |
| 50 | Craigslist | P A | Classifieds | listings, search |

## Findings

1. One type does not fit: 44 of 50 combine surfaces (public pages plus an app, often plus admin or
   an API). Only Google Search, stripe.com, BBC, Weather.com and a docs site are close to one
   surface.
2. Realtime is a capability, not a type: 22 of 50 use it, across social, SaaS, AI and marketplaces.
3. The six categories were too thin. Missing: marketplace (8 sites, the largest group), social
   network versus community, education, fintech, travel and booking, media streaming, publishing,
   directory and reviews, docs.
4. Recurring capabilities: payments or subscriptions (about half), search (about half), uploads and
   media, notifications, roles and permissions, i18n, maps, moderation.
5. "API service" alone is rare among well-known sites; an API is one surface beside a public site.

## Proposed model

1. Name, description.
2. Surfaces, multi-select: public site, signed-in app, admin area, public API.
3. Category, one of 14: SaaS/productivity, marketplace, e-commerce (single seller), social network,
   community/forum, publishing/blog, news/media, media streaming, education, fintech,
   travel/booking, directory/reviews, docs/marketing, AI app.
4. Capabilities, pre-ticked by category and editable: auth, payments/subscriptions, search, uploads,
   realtime, notifications, roles, i18n, maps, background flows.
5. Follow-ups only for what is ticked: auth methods and paths, data store and starter entities, SEO
   (only with a public site), look and feel, deploy.

A category also picks starter entities: marketplace (listings, sellers, orders, reviews, payments),
education (courses, lessons, progress), community (posts, comments, votes, moderation).
