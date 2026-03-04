import assert from "node:assert";
import { _reinitUrlStore, matchRoute, redirect, registerRoutes } from "@fast/core";

export async function runRouterConfigDemo() {
  console.log("\n--- Router Config Demo (PRD-09) ---");

  // Isolate URL store for this test
  _reinitUrlStore();

  // 1. Register Routes
  console.log("1. Registering Routes...");
  registerRoutes([
    {
      path: "/",
      page: () => null as any,
    },
    {
      path: "/users/:id",
      page: (params) => {
        console.log(`   -> [Render] UserPage for ID: ${params.id}`);
        return null as any;
      },
    },
    {
      path: "/protected",
      page: () => null as any,
      guard: async (ctx) => {
        console.log(`   -> [Guard] Intercepted access to ${ctx.pathname}`);
        return redirect("/login");
      },
    },
    {
      path: "/login",
      page: () => null as any,
    },
    {
      path: "/*",
      page: (params) => {
        const slug = Array.isArray(params.slug) ? params.slug : [];
        console.log(`   -> [Render] 404/Fallback for slug: ${slug.join("/")}`);
        return null as any;
      },
    },
  ]);
  console.log("   -> Routes registered successfully.");

  // 2. Match Static Path
  console.log("\n2. Matching Static Path '/'...");
  const match1 = matchRoute("/");
  assert(match1 !== null);
  assert(match1.route.path === "/");
  console.log("   -> Matched:", match1.route.path);

  // 3. Match Dynamic Path
  console.log("\n3. Matching Dynamic Path '/users/123'...");
  const match2 = matchRoute("/users/123");
  assert(match2 !== null);
  assert(match2.route.path === "/users/:id");
  assert(match2.params.id === "123");
  console.log("   -> Matched Pattern:", match2.route.path);
  console.log("   -> Extracted Params:", match2.params);

  // 4. Test Guard Redirect (this simulates what navigate() does under the hood)
  console.log("\n4. Testing Guard Redirect on '/protected'...");
  const match3 = matchRoute("/protected");
  assert(match3?.route.guard);

  const guardResult = await match3.route.guard({
    pathname: "/protected",
    query: {},
    params: {},
    request: new Request("http://localhost/protected"),
  });

  assert(guardResult && guardResult._isRedirect === true);
  assert(guardResult.url === "/login");
  console.log("   -> Guard correctly returned redirect to:", guardResult.url);

  // 5. Match Catch-all Path
  console.log("\n5. Matching Catch-all Path '/unknown/path/here'...");
  const match4 = matchRoute("/unknown/path/here");
  assert(match4 !== null);
  assert(match4.route.path === "/*");
  // The wildcard segment gets captured as the 'slug' array in PRD-09 matchers
  assert(Array.isArray(match4.params.slug));
  assert(match4.params.slug.join("/") === "unknown/path/here");
  console.log("   -> Matched Fallback Pattern:", match4.route.path);
  console.log("   -> Extracted Slug:", match4.params.slug);

  console.log("\n✓ Router Config Demo passed.");
}
