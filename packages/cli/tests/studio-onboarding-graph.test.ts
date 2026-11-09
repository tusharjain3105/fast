import { describe, expect, it } from "bun:test";

import {
  answerIssues,
  blueprintFromAnswers,
  CAPABILITIES,
  CATEGORIES,
  categoryInfo,
  normalizeAnswer,
  QUESTIONS,
  resolveAnswers,
  SURFACES,
  visibleQuestions,
} from "../src/studio/ui/onboarding/graph";

function ids(list: readonly { id: string }[]): string[] {
  return list.map((item) => item.id);
}

// ---------------------------------------------------------------------------
// PRD-154 step 3 (FR2): the question graph is data, with defaults, dependencies and skip
// ---------------------------------------------------------------------------

describe("graph: the model from the 50-site reality check", () => {
  it("has four surfaces, 14 categories and ten capabilities", () => {
    expect(ids(SURFACES)).toEqual(["public", "app", "admin", "api"]);
    expect(CATEGORIES).toHaveLength(14);
    expect(new Set(ids(CATEGORIES)).size).toBe(14);
    expect(ids(CAPABILITIES)).toEqual([
      "auth",
      "payments",
      "search",
      "uploads",
      "realtime",
      "notifications",
      "roles",
      "i18n",
      "maps",
      "flows",
    ]);
  });

  it("every question has a label, a default and, when it offers options, a default among them", () => {
    const resolved = resolveAnswers({});
    for (const question of QUESTIONS) {
      expect(question.label.length).toBeGreaterThan(0);
      const value = question.defaultValue(resolved.values);
      expect(value).toBeDefined();
      if (question.options === undefined) continue;
      const options = ids(question.options);
      for (const picked of Array.isArray(value) ? value : [value]) {
        expect(options).toContain(picked);
      }
    }
  });

  it("question ids are unique and every dependency points at an earlier question", () => {
    const seen = new Set<string>();
    for (const question of QUESTIONS) {
      expect(seen.has(question.id)).toBe(false);
      for (const dep of question.dependsOn) expect(seen.has(dep)).toBe(true);
      seen.add(question.id);
    }
  });
});

describe("graph: skip", () => {
  it("no answers at all resolves every visible question to its default, with no issues", () => {
    const resolved = resolveAnswers({});
    for (const question of visibleQuestions(resolved.values)) {
      expect(resolved.values[question.id]).toBeDefined();
      expect(resolved.source[question.id]).toBe("default");
    }
    expect(answerIssues(resolved.values)).toEqual([]);
  });

  it("skipping after picking a category still yields a complete, consistent answer set", () => {
    for (const category of CATEGORIES) {
      const resolved = resolveAnswers({ category: category.id });
      expect(answerIssues(resolved.values)).toEqual([]);
    }
  });
});

describe("graph: category pre-ticks capabilities", () => {
  it("a marketplace ticks auth, payments, search, uploads, notifications and roles", () => {
    const { values } = resolveAnswers({ category: "marketplace", surfaces: ["public", "app"] });
    expect(values.capabilities).toEqual(
      expect.arrayContaining(["auth", "payments", "search", "uploads", "notifications", "roles"]),
    );
    expect(values.capabilities).not.toContain("maps");
  });

  it("a docs site with only a public surface ticks search and nothing that needs sign-in", () => {
    const { values } = resolveAnswers({ category: "docs", surfaces: ["public"] });
    expect(values.capabilities).toEqual(["search"]);
  });

  it("changing the category re-ticks capabilities the user never edited", () => {
    const before = resolveAnswers({ category: "education" }).values.capabilities;
    const after = resolveAnswers({ category: "ai" }).values.capabilities;
    expect(before).not.toEqual(after);
    expect(after).toContain("realtime");
  });

  it("capabilities the user ticked stick when the category changes", () => {
    const { values, source } = resolveAnswers({
      category: "ai",
      capabilities: ["auth", "maps"],
    });
    expect(values.capabilities).toEqual(["auth", "maps"]);
    expect(source.capabilities).toBe("you");
  });

  it("a signed-in app or an admin area adds auth, and an admin area adds roles", () => {
    const docs = resolveAnswers({ category: "docs", surfaces: ["public", "admin"] }).values;
    expect(docs.capabilities).toEqual(expect.arrayContaining(["auth", "roles"]));
  });

  it("starter entities and roles come from the category", () => {
    const market = resolveAnswers({ category: "marketplace" }).values;
    expect(market["data.entities"]).toEqual(["Listing", "Seller", "Order", "Review", "Payment"]);
    expect(market["roles.list"]).toEqual(["buyer", "seller", "admin"]);
    const school = resolveAnswers({ category: "education" }).values;
    expect(school["data.entities"]).toEqual(["Course", "Lesson", "Progress"]);
    expect(categoryInfo("community").entities).toEqual(["Post", "Comment", "Vote", "Report"]);
  });
});

describe("graph: follow-ups only for what is ticked", () => {
  it("auth methods and paths show only with auth", () => {
    const off = visibleQuestions(
      resolveAnswers({ surfaces: ["public"], category: "docs", capabilities: ["search"] }).values,
    );
    expect(ids(off)).not.toContain("auth.methods");
    expect(ids(off)).not.toContain("auth.loginPath");
    const on = visibleQuestions(resolveAnswers({ capabilities: ["auth"] }).values);
    expect(ids(on)).toEqual(expect.arrayContaining(["auth.methods", "auth.loginPath"]));
  });

  it("SEO shows only with a public site", () => {
    const noPublic = resolveAnswers({ surfaces: ["app"] }).values;
    expect(ids(visibleQuestions(noPublic))).not.toContain("seo");
    expect(noPublic.seo).toBeUndefined();
    expect(ids(visibleQuestions(resolveAnswers({ surfaces: ["public"] }).values))).toContain("seo");
  });

  it("payments, roles and languages ask their follow-up only when ticked", () => {
    const none = ids(visibleQuestions(resolveAnswers({ capabilities: ["search"] }).values));
    for (const id of ["payments.model", "roles.list", "i18n.locales"]) {
      expect(none).not.toContain(id);
    }
    const all = ids(
      visibleQuestions(resolveAnswers({ capabilities: ["payments", "roles", "i18n"] }).values),
    );
    for (const id of ["payments.model", "roles.list", "i18n.locales"]) expect(all).toContain(id);
  });

  it("data store, look and feel and deploy are always asked", () => {
    const shown = ids(visibleQuestions(resolveAnswers({}).values));
    for (const id of ["data.store", "data.entities", "look.theme", "look.ui", "deploy"]) {
      expect(shown).toContain(id);
    }
  });

  it("an answer to a hidden question is kept but has no effect", () => {
    const { values } = resolveAnswers({ surfaces: ["app"], seo: "off" });
    expect(values.seo).toBeUndefined();
  });

  it("the payment model defaults by category", () => {
    const pick = (category: string): unknown =>
      resolveAnswers({ category, capabilities: ["payments"] }).values["payments.model"];
    expect(pick("marketplace")).toBe("marketplace");
    expect(pick("saas")).toBe("subscriptions");
    expect(pick("ecommerce")).toBe("one-time");
  });

  it("the signed-in landing path follows the surfaces", () => {
    expect(resolveAnswers({ surfaces: ["public", "app"] }).values["auth.homePath"]).toBe("/app");
    expect(resolveAnswers({ surfaces: ["public", "admin"] }).values["auth.homePath"]).toBe(
      "/admin",
    );
  });
});

describe("graph: answers Claude pre-fills sit between the defaults and the user's own", () => {
  it("a pre-fill overrides a default and the user's answer overrides a pre-fill", () => {
    const resolved = resolveAnswers(
      { "look.theme": "dark" },
      { category: "marketplace", "look.theme": "light" },
    );
    expect(resolved.values.category).toBe("marketplace");
    expect(resolved.source.category).toBe("claude");
    expect(resolved.values["look.theme"]).toBe("dark");
    expect(resolved.source["look.theme"]).toBe("you");
    expect(resolved.source.deploy).toBe("default");
  });

  it("an invalid pre-fill is ignored and the default stands", () => {
    const resolved = resolveAnswers({}, { category: "casino", surfaces: ["moon"] });
    expect(resolved.values.category).toBe("saas");
    expect(resolved.values.surfaces).toEqual(["public", "app"]);
  });
});

describe("graph: requirements", () => {
  it("unticking auth with a signed-in app is an issue the user has to settle", () => {
    const { values } = resolveAnswers({ surfaces: ["public", "app"], capabilities: ["search"] });
    expect(answerIssues(values)).toEqual([
      { question: "capabilities", message: "A signed-in app or an admin area needs auth." },
    ]);
  });

  it("no surfaces at all is an issue", () => {
    const { values } = resolveAnswers({ surfaces: [] });
    expect(answerIssues(values).map((issue) => issue.question)).toContain("surfaces");
  });

  it("a login path must be a path", () => {
    const { values } = resolveAnswers({ capabilities: ["auth"], "auth.loginPath": "login now" });
    expect(answerIssues(values).map((issue) => issue.question)).toContain("auth.loginPath");
  });
});

describe("graph: normalizeAnswer", () => {
  it("accepts options of the question, trimmed text and lists, and refuses the rest", () => {
    expect(normalizeAnswer("category", "marketplace")).toBe("marketplace");
    expect(normalizeAnswer("category", "casino")).toBeNull();
    expect(normalizeAnswer("surfaces", ["app", "public", "app"])).toEqual(["public", "app"]);
    expect(normalizeAnswer("surfaces", ["app", "moon"])).toBeNull();
    expect(normalizeAnswer("auth.loginPath", "  /sign-in ")).toBe("/sign-in");
    expect(normalizeAnswer("data.entities", ["Listing", " Bid ", "", "Bid"])).toEqual([
      "Listing",
      "Bid",
    ]);
    expect(normalizeAnswer("data.entities", "Listing")).toBeNull();
    expect(normalizeAnswer("nope", "x")).toBeNull();
    expect(normalizeAnswer("auth.loginPath", "x".repeat(500))).toBeNull();
  });
});

describe("graph: blueprintFromAnswers", () => {
  it("derives pages by surface and starter entities from the answers alone", () => {
    const { values } = resolveAnswers({ category: "marketplace", surfaces: ["public", "app"] });
    const blueprint = blueprintFromAnswers(values);
    expect(blueprint.entities.map((e) => e.name)).toEqual([
      "Listing",
      "Seller",
      "Order",
      "Review",
      "Payment",
    ]);
    const paths = blueprint.routes.map((r) => `${r.surface} ${r.path}`);
    expect(paths).toEqual(
      expect.arrayContaining(["public /", "public /login", "app /app", "public /listings"]),
    );
    expect(paths.some((path) => path.startsWith("admin "))).toBe(false);
    expect(blueprint.flows).toEqual([]);
  });

  it("an admin area and a public API get their own pages", () => {
    const { values } = resolveAnswers({ surfaces: ["admin", "api"], category: "saas" });
    const paths = blueprintFromAnswers(values).routes.map((r) => `${r.surface} ${r.path}`);
    expect(paths).toEqual(expect.arrayContaining(["admin /admin", "api /api/health"]));
  });
});
