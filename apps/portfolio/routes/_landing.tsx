export function Header() {
  return (
    <nav aria-label={"Main navigation"}>
      <a class={"brand"} href={"/"} aria-label={"FAST home"}>
        <svg class={"fast-mark"} viewBox={"0 0 56 40"} aria-hidden={"true"} focusable={"false"}>
          <defs>
            <lineargradient
              id={"fast-mark-ink"}
              x1={"0"}
              y1={"1"}
              x2={"1"}
              y2={"0"}
              gradientUnits={"objectBoundingBox"}
            >
              <stop stop-color={"#aa8df7"}></stop>
              <stop offset={".73"} stop-color={"#aafaeb"}></stop>
              <stop offset={"1"} stop-color={"#edfef9"}></stop>
            </lineargradient>
          </defs>
          <g fill={"url(#fast-mark-ink)"}>
            <path class={"mark-stroke mark-spine"} d={"M19 4H29L13 36H3Z"}></path>
            <path class={"mark-stroke mark-top"} d={"M31 4H55L49 13H26Z"}></path>
            <path class={"mark-stroke mark-mid"} d={"M24 18H43L37 26H20Z"}></path>
          </g>
        </svg>
        <span>{"FAST"}</span>
      </a>
      <div>
        <a href={"/#framework"}>{"Framework"}</a>
        <a href={"/docs"}>{"Docs"}</a>
        <a href={"/#studio"}>{"Studio"}</a>
        <a href={"/#compare"}>{"Compare"}</a>
        <a class={"button"} href={"https://github.com/tusharjain3105/fast"}>
          {"GitHub"}
        </a>
      </div>
    </nav>
  );
}

export function Footer() {
  return (
    <footer>
      <span>{"FAST · Full-stack TypeScript"}</span>
      <a href={"https://github.com/tusharjain3105/fast"}>{"View source on GitHub"}</a>
    </footer>
  );
}

export function Hero() {
  return (
    <section class={"hero"} aria-labelledby={"hero-title"}>
      <div>
        <div class={"rail"}>{"FULL-STACK TYPESCRIPT / BUN"}</div>
        <h1 id={"hero-title"}>
          <span class={"headline-first"}>{"Build the app,"}</span>
          <span>{"not the stack."}</span>
        </h1>
        <p>
          {
            "FAST brings routing, forms, auth and typed SQLite into one framework, so you can start with the workflow your app actually needs."
          }
        </p>
        <div class={"actions"}>
          <a class={"button primary"} href={"/docs/getting-started/installation"}>
            {"Read the quickstart"}
          </a>
          <a class={"button"} href={"#example"}>
            {"See an app example"}
          </a>
        </div>
      </div>
      <figure class={"hero-motion"}>
        <svg
          aria-hidden={"true"}
          preserveAspectRatio={"xMidYMid slice"}
          viewBox={"0 0 600 425"}
          xmlns={"http://www.w3.org/2000/svg"}
          focusable={"false"}
        >
          {" "}
          <defs>
            <radialgradient id={"motion-night"} cx={".83"} cy={".25"} r={".84"}>
              <stop stop-color={"#2f3e73"}></stop>
              <stop offset={".58"} stop-color={"#131c38"}></stop>
              <stop offset={"1"} stop-color={"#0c1026"}></stop>
            </radialgradient>
            <lineargradient id={"stream-teal"}>
              <stop stop-color={"#4766d9"} stop-opacity={"0"}></stop>
              <stop offset={".45"} stop-color={"#6f74eb"}></stop>
              <stop offset={".79"} stop-color={"#93f9e8"}></stop>
              <stop offset={"1"} stop-color={"#72d2ff"} stop-opacity={"0"}></stop>
            </lineargradient>
            <lineargradient id={"stream-violet"}>
              <stop stop-color={"#8658d4"} stop-opacity={"0"}></stop>
              <stop offset={".58"} stop-color={"#bb88fb"}></stop>
              <stop offset={".82"} stop-color={"#e8c7fd"}></stop>
              <stop offset={"1"} stop-color={"#7267ee"} stop-opacity={"0"}></stop>
            </lineargradient>
            <pattern id={"motion-grid"} width={"20"} height={"20"} patternunits={"userSpaceOnUse"}>
              <circle cx={"1"} cy={"1"} r={".9"} fill={"#9caee0"}></circle>
            </pattern>
          </defs>{" "}
          <path fill={"url(#motion-night)"} d={"M0 0h600v425H0z"}></path>
          <path fill={"url(#motion-grid)"} opacity={".21"} d={"M0 0h600v425H0z"}></path>
          <g fill={"none"} stroke={"#809bdf"} opacity={".27"}>
            <circle cx={"470"} cy={"112"} r={"158"}></circle>
            <circle cx={"470"} cy={"112"} r={"121"} stroke-dasharray={"1 7"}></circle>
            <path d={"M0 339h600M470 0v425"}></path>
          </g>{" "}
          <g fill={"none"} stroke-linecap={"round"}>
            <path
              d={"M-48 132 C84 129 183 89 258 126 Q377 48 748 61"}
              stroke={"url(#stream-violet)"}
              stroke-width={"2.5"}
              opacity={"0.83"}
            ></path>
            <path
              d={"M-48 152 C95 149 191 109 260 132 Q380 54 748 67"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 172 C106 169 199 129 262 138 Q383 60 748 73"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 192 C117 189 207 149 264 144 Q386 66 748 79"}
              stroke={"url(#stream-violet)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 212 C128 209 215 169 266 150 Q389 72 748 85"}
              stroke={"url(#stream-teal)"}
              stroke-width={"2.5"}
              opacity={"0.83"}
            ></path>
            <path
              d={"M-48 232 C139 229 223 189 268 156 Q392 78 748 91"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 252 C150 249 231 209 270 162 Q395 84 748 97"}
              stroke={"url(#stream-violet)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 272 C161 269 239 229 272 168 Q398 90 748 103"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 292 C172 289 247 249 274 174 Q401 96 748 109"}
              stroke={"url(#stream-teal)"}
              stroke-width={"2.5"}
              opacity={"0.83"}
            ></path>
            <path
              d={"M-48 312 C183 309 255 269 276 180 Q404 102 748 115"}
              stroke={"url(#stream-violet)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 332 C194 329 263 289 278 186 Q407 108 748 121"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 352 C205 349 271 309 280 192 Q410 114 748 127"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 372 C216 369 279 329 282 198 Q413 120 748 133"}
              stroke={"url(#stream-violet)"}
              stroke-width={"2.5"}
              opacity={"0.83"}
            ></path>
            <path
              d={"M-48 392 C227 389 287 349 284 204 Q416 126 748 139"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 412 C238 409 295 369 286 210 Q419 132 748 145"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 432 C249 429 303 389 288 216 Q422 138 748 151"}
              stroke={"url(#stream-violet)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 452 C260 449 311 409 290 222 Q425 144 748 157"}
              stroke={"url(#stream-teal)"}
              stroke-width={"2.5"}
              opacity={"0.83"}
            ></path>
            <path
              d={"M-48 472 C271 469 319 429 292 228 Q428 150 748 163"}
              stroke={"url(#stream-teal)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
            <path
              d={"M-48 492 C282 489 327 449 294 234 Q431 156 748 169"}
              stroke={"url(#stream-violet)"}
              stroke-width={"1.15"}
              opacity={"0.53"}
            ></path>
          </g>
          <g fill={"none"}>
            <path
              class={"comet"}
              pathLength={"100"}
              style={"--launch:144ms"}
              d={"M-48 192 C117 189 207 149 264 144 Q386 66 748 79"}
            ></path>
            <path
              class={"comet"}
              pathLength={"100"}
              style={"--launch:216ms"}
              d={"M-48 272 C161 269 239 229 272 168 Q398 90 748 103"}
            ></path>
            <path
              class={"comet"}
              pathLength={"100"}
              style={"--launch:288ms"}
              d={"M-48 352 C205 349 271 309 280 192 Q410 114 748 127"}
            ></path>
            <path
              class={"comet"}
              pathLength={"100"}
              style={"--launch:360ms"}
              d={"M-48 432 C249 429 303 389 288 216 Q422 138 748 151"}
            ></path>
          </g>
        </svg>
        <div class={"arch-map"}>
          <p class={"arch-label"}>{"INSIDE FAST"}</p>
          <ol aria-label={"FAST application layers"}>
            <li>
              <b>{"Pages"}</b>
              <span>{"File-based routes and layouts"}</span>
            </li>
            <li>
              <b>{"Server"}</b>
              <span>{"Server functions and runtime validation"}</span>
            </li>
            <li>
              <b>{"Access"}</b>
              <span>{"Sessions and protected routes"}</span>
            </li>
            <li>
              <b>{"Data"}</b>
              <span>{"Typed SQLite"}</span>
            </li>
          </ol>
        </div>
      </figure>
    </section>
  );
}

export function Framework() {
  return (
    <section class={"section"} id={"framework"}>
      <div class={"eyebrow"}>{"The framework"}</div>
      <h2>{"From route to database."}</h2>
      <p class={"lede"}>
        {
          "Start with an app that takes input, stores data and decides who can see what. Add pieces when your product needs them, not just to get the first form working."
        }
      </p>
      <div class={"rows"}>
        {" "}
        <div class={"row"}>
          <h3>{"Routes & rendering"}</h3>
          <p>
            {
              "Organize pages around files and layouts. Load data on the server and choose static or server rendering to fit the route."
            }
          </p>
        </div>{" "}
        <div class={"row"}>
          <h3>{"Forms & validation"}</h3>
          <p>
            {
              "Handle mutations with server functions and validate untrusted input at runtime. TypeScript types alone do not check a request."
            }
          </p>
        </div>{" "}
        <div class={"row"}>
          <h3>{"Auth & typed SQLite"}</h3>
          <p>
            {
              "Use sessions and route guards for protected screens, with typed database access for persistence."
            }
          </p>
        </div>{" "}
        <div class={"row"}>
          <h3>{"Fine-grained state"}</h3>
          <p>
            {
              "Keep shared state outside a single component and update the parts of the UI that depend on it."
            }
          </p>
        </div>{" "}
      </div>
    </section>
  );
}

export function AppExample() {
  return (
    <section class={"section"} id={"example"}>
      <div class={"eyebrow"}>{"A complete app, not just a page"}</div>
      <h2>{"Build an expense approval desk."}</h2>
      <p class={"lede"}>
        {
          "An illustrative workflow: a teammate submits an expense, a manager reviews it, and the decision becomes part of the record."
        }
      </p>
      <ol class={"app-story"}>
        <li>
          <span>{"/expenses/new"}</span>
          <div>
            <h3>{"Submit an expense"}</h3>
            <p>
              {
                "A file-based page renders the form. A server function validates the input and records it in typed SQLite."
              }
            </p>
          </div>
          <a href={"/docs/server/server-functions"}>{"Server functions"}</a>
        </li>
        <li>
          <span>{"/review"}</span>
          <div>
            <h3>{"Protect the review queue"}</h3>
            <p>
              {
                "A server-side session check controls access. A route loader fetches records for the reviewer."
              }
            </p>
          </div>
          <a href={"/docs/data/auth-and-session"}>{"Auth and sessions"}</a>
        </li>
        <li>
          <span>{"APPROVAL"}</span>
          <div>
            <h3>{"Wait without holding a request open"}</h3>
            <p>
              {
                "A durable flow can pause for approval and keep pending reminders across server restarts."
              }
            </p>
          </div>
          <a href={"/docs/server/flows"}>{"Durable flows"}</a>
        </li>
        <li>
          <span>{"/expenses/:id"}</span>
          <div>
            <h3>{"Show the decision"}</h3>
            <p>
              {
                "Load the latest status and keep shared UI state in sync. Add WebSockets or server-sent events when the review queue needs live updates."
              }
            </p>
          </div>
          <a href={"/docs/realtime/realtime"}>{"Real-time APIs"}</a>
        </li>
      </ol>
    </section>
  );
}

export function Studio() {
  return (
    <section class={"section split"} id={"studio"}>
      <div>
        <div class={"eyebrow"}>{"FAST Studio"}</div>
        <h2>{"Plan it. Build it. Review it."}</h2>
        <p>
          {
            "Turn an idea into a plan, let Studio make changes on a separate branch, then review the diff before deciding whether to keep it."
          }
        </p>
      </div>
      <div class={"snippet"}>
        <pre aria-label={"Studio workflow"}>
          {
            "Describe the change\nReview the plan\nBuild in a separate branch\nInspect checks and diff\nKeep or discard"
          }
        </pre>
        <p>{"Studio workflow overview"}</p>
      </div>
    </section>
  );
}

export function UseCases() {
  return (
    <section class={"section"}>
      <div class={"eyebrow"}>{"Where it fits"}</div>
      <h2>{"Start with a real workflow."}</h2>
      <div class={"choice"}>
        <article>
          <h3>{"Internal tools"}</h3>
          <p>{"Protected admin screens, searchable records and everyday approval forms."}</p>
        </article>
        <article>
          <h3>{"Small SaaS products"}</h3>
          <p>{"Account pages, customer dashboards and the data that powers them."}</p>
        </article>
      </div>
      <div class={"actions"}>
        <a class={"button primary"} href={"/docs/getting-started/installation"}>
          {"Read the installation guide"}
        </a>
      </div>
    </section>
  );
}

export function Comparison() {
  return (
    <section class={"section"} id={"compare"}>
      <div class={"eyebrow"}>{"FAST vs the alternatives"}</div>
      <h2>{"What does FAST give you in one stack?"}</h2>
      <p class={"lede"}>
        {
          "For an app with protected screens, forms, and records, FAST’s trade-off is deliberate: choose Bun and FAST’s UI model, and get auth, typed SQLite and durable flows in the framework. Here’s what that replaces, and what it doesn’t."
        }
      </p>
      <p class={"compare-mobile-hint"}>{"Swipe to see all five frameworks."}</p>
      <div
        class={"matrix-scroll"}
        tabindex={"0"}
        role={"region"}
        aria-label={"Scrollable framework comparison"}
      >
        <table class={"compare-matrix"}>
          <caption>
            {"Framework-provided building blocks. This is not a performance benchmark."}
          </caption>
          <thead>
            <tr>
              <th scope={"col"}>{"Capability"}</th>
              <th scope={"col"}>{"FAST"}</th>
              <th scope={"col"}>{"Next.js"}</th>
              <th scope={"col"}>{"TanStack Start"}</th>
              <th scope={"col"}>{"Astro"}</th>
              <th scope={"col"}>{"ElysiaJS"}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope={"row"}>{"Starting point"}</th>
              <td class={"fast-col"}>{"Bun + TypeScript app stack"}</td>
              <td>{"Full-stack React App Router"}</td>
              <td>{"Full-stack React with TanStack Router"}</td>
              <td>{"Content-first web framework"}</td>
              <td>{"TypeScript API framework"}</td>
            </tr>
            <tr>
              <th scope={"row"}>{"UI and rendering"}</th>
              <td class={"fast-col"}>
                {"FAST JSX and fine-grained state; static or server rendering per route"}
              </td>
              <td>{"React Server and Client Components; static or dynamic rendering"}</td>
              <td>{"React with full-document SSR and streaming"}</td>
              <td>
                {"HTML-first pages with opt-in interactive islands; on-demand rendering available"}
              </td>
              <td>{"No app UI stack; return API responses or serve content"}</td>
            </tr>
            <tr>
              <th scope={"row"}>{"Server logic"}</th>
              <td class={"fast-col"}>{"Server functions, route loaders and runtime schemas"}</td>
              <td>{"Server Actions and Route Handlers"}</td>
              <td>{"Server functions and typed route loaders"}</td>
              <td>{"Endpoints, middleware and Astro Actions"}</td>
              <td>{"Typed routes, schema validation and lifecycle hooks"}</td>
            </tr>
            <tr>
              <th scope={"row"}>{"Auth and data"}</th>
              <td class={"fast-col"}>{"First-party session/auth primitives and typed SQLite"}</td>
              <td>{"Bring auth and database choices; Next.js documents recommended patterns"}</td>
              <td>{"Bring an auth solution and database; Start documents integration patterns"}</td>
              <td>{"Astro provides session storage; choose auth and app data storage"}</td>
              <td>{"Backend auth and data depend on the plugins and libraries you choose"}</td>
            </tr>
            <tr>
              <th scope={"row"}>{"Long-running work"}</th>
              <td class={"fast-col"}>{"Durable flows for approvals, timers and retries"}</td>
              <td>{"Choose a workflow engine when the app needs durable jobs"}</td>
              <td>{"Choose a workflow engine when the app needs durable jobs"}</td>
              <td>{"Choose workflow tooling or a separate backend when needed"}</td>
              <td>{"Choose job or workflow tooling alongside the API"}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class={"matrix-note"}>
        {
          "“Choose” means it’s not part of the core setup compared here. It does not mean the framework can’t support it."
        }
      </p>
      <details class={"compare-sources"}>
        <summary>{"Sources and scope"}</summary>
        <p>
          <a href={"/docs"}>{"FAST docs"}</a>
          {" · "}
          <a href={"https://nextjs.org/docs/app"}>{"Next.js App Router"}</a>
          {" · "}
          <a href={"https://nextjs.org/docs/app/guides/authentication"}>{"Next.js auth guide"}</a>
          {" · "}
          <a href={"https://tanstack.com/start/latest/docs/framework/react/overview"}>
            {"TanStack Start overview"}
          </a>
          {" · "}
          <a href={"https://docs.astro.build/en/concepts/why-astro/"}>{"Astro architecture"}</a>
          {" · "}
          <a href={"https://docs.astro.build/en/guides/sessions/"}>{"Astro sessions"}</a>
          {" · "}
          <a href={"https://elysiajs.com/"}>{"ElysiaJS docs"}</a>
        </p>
      </details>
    </section>
  );
}
