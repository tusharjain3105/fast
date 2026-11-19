import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type ClaudePlan,
  PLAN_JSON_SCHEMA,
  validateEntity,
  validatePlan,
  validateRoute,
} from "../src/studio/ui/onboarding/plan";

const RECORDED = join(import.meta.dir, "fixtures", "claude-plan", "collectibles.json");

function recorded(): ClaudePlan {
  const result = JSON.parse(readFileSync(RECORDED, "utf8")) as { structured_output: ClaudePlan };
  return result.structured_output;
}

function valid(): ClaudePlan {
  return {
    appName: "Vaultline",
    message: "Got it: a public catalog, buyer and seller accounts, and live auctions.",
    surfaces: ["public", "app", "admin"],
    category: "marketplace",
    capabilities: ["auth", "payments", "realtime", "uploads"],
    entities: [
      {
        name: "Item",
        fields: [
          { name: "title", type: "text", required: true },
          { name: "price", type: "real", required: false },
        ],
        relations: [],
      },
      {
        name: "Bid",
        fields: [{ name: "amount", type: "real", required: true }],
        relations: [{ kind: "belongs-to", entity: "Item" }],
      },
    ],
    routes: [
      { path: "/", kind: "page", surface: "public", purpose: "Home" },
      { path: "/items/[id]", kind: "page", surface: "public", purpose: "An item with live bids" },
      { path: "/account/bids", kind: "page", surface: "app", purpose: "My bids" },
      { path: "/admin/disputes", kind: "page", surface: "admin", purpose: "Disputes" },
    ],
    flows: [{ name: "Sell", purpose: "List an item", steps: ["Details", "Photos", "Review"] }],
    questions: [
      {
        id: "authenticity",
        question: "How do buyers trust an item is real?",
        why: "It decides whether there is a verification step.",
        options: [
          { id: "certificate", label: "Sellers upload a certificate" },
          { id: "grader", label: "A grader verifies items above a value" },
        ],
        recommended: "grader",
      },
      {
        id: "fees",
        question: "How do you make money?",
        why: "Checkout needs it.",
        options: [
          { id: "commission", label: "Commission per sale" },
          { id: "premium", label: "Buyer's premium" },
        ],
        recommended: "commission",
      },
    ],
    assumptions: ["Escrow payments", "Photo uploads"],
  };
}

function errorsOf(value: unknown, options?: Parameters<typeof validatePlan>[1]): string[] {
  const result = validatePlan(value, options);
  return result.ok ? [] : result.errors;
}

// ---------------------------------------------------------------------------
// PRD-154 step 3 (FR6): the fixed schema a planning turn must answer in
// ---------------------------------------------------------------------------

describe("plan: PLAN_JSON_SCHEMA", () => {
  it("is a closed object schema requiring every top-level field", () => {
    expect(PLAN_JSON_SCHEMA.type).toBe("object");
    expect(PLAN_JSON_SCHEMA.additionalProperties).toBe(false);
    expect([...PLAN_JSON_SCHEMA.required].sort()).toEqual(
      [
        "appName",
        "assumptions",
        "capabilities",
        "category",
        "entities",
        "flows",
        "message",
        "questions",
        "routes",
        "surfaces",
      ].sort(),
    );
  });

  it("serialises to JSON for --json-schema, under 16 KB", () => {
    const text = JSON.stringify(PLAN_JSON_SCHEMA);
    expect(JSON.parse(text)).toEqual(PLAN_JSON_SCHEMA);
    expect(text.length).toBeLessThan(16_000);
  });
});

describe("plan: validatePlan, valid", () => {
  it("accepts a complete plan as it is", () => {
    const result = validatePlan(valid());
    expect(result).toEqual({ ok: true, plan: valid() });
  });

  it("accepts the plan recorded from a real claude run (collectibles marketplace)", () => {
    const plan = recorded();
    const result = validatePlan(plan);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.plan.category).toBe("marketplace");
    expect(result.plan.questions.length).toBeGreaterThanOrEqual(2);
    expect(result.plan.questions.length).toBeLessThanOrEqual(7);
  });

  it("trims text and drops duplicate surfaces and capabilities", () => {
    const plan = valid() as unknown as Record<string, unknown>;
    plan.appName = "  Vaultline  ";
    plan.surfaces = ["public", "app", "public", "admin"];
    plan.capabilities = ["auth", "auth", "payments", "realtime", "uploads"];
    const result = validatePlan(plan);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.appName).toBe("Vaultline");
    expect(result.plan.surfaces).toEqual(["public", "app", "admin"]);
    expect(result.plan.capabilities).toEqual(["auth", "payments", "realtime", "uploads"]);
  });

  it("later turns may ask no more questions", () => {
    const plan = { ...valid(), questions: [] };
    expect(errorsOf(plan)).toContain("questions: expected 2 to 7, got 0");
    expect(validatePlan(plan, { minQuestions: 0 }).ok).toBe(true);
  });
});

describe("plan: validatePlan, invalid", () => {
  it("refuses anything that is not an object", () => {
    for (const value of [null, "plan", 3, [], undefined]) {
      expect(errorsOf(value)).toEqual(["plan: expected an object"]);
    }
  });

  it("refuses unknown fields at every level", () => {
    expect(errorsOf({ ...valid(), extra: 1 })).toContain("extra: unknown field");
    const plan = valid();
    (plan.entities[0] as unknown as Record<string, unknown>).table = "items";
    expect(errorsOf(plan)).toContain("entities[0].table: unknown field");
  });

  it("refuses a category, surface, capability or field type outside the lists", () => {
    const plan = valid() as unknown as Record<string, unknown>;
    plan.category = "casino";
    plan.surfaces = ["public", "moon"];
    plan.capabilities = ["telepathy"];
    const errors = errorsOf(plan);
    expect(errors).toContain('category: "casino" is not one of the 14 categories');
    expect(errors).toContain('surfaces[1]: "moon" is not a surface');
    expect(errors).toContain('capabilities[0]: "telepathy" is not a capability');
    const typed = valid();
    (typed.entities[0]?.fields[0] as unknown as Record<string, unknown>).type = "blob";
    expect(errorsOf(typed)).toContain('entities[0].fields[0].type: "blob" is not a field type');
  });

  it("refuses names that cannot become code, duplicates, and relations to nothing", () => {
    const plan = valid();
    (plan.entities[0] as { name: string }).name = "item table";
    (plan.entities[1]?.fields[0] as { name: string }).name = "Amount!";
    plan.entities[1]?.relations.push({ kind: "has-many", entity: "Ghost" });
    plan.routes.push({ path: "/", kind: "page", surface: "public", purpose: "again" });
    const errors = errorsOf(plan);
    expect(errors).toContain('entities[0].name: "item table" is not a PascalCase name');
    expect(errors).toContain('entities[1].fields[0].name: "Amount!" is not a camelCase name');
    expect(errors).toContain('entities[1].relations[1].entity: "Ghost" is not an entity');
    expect(errors).toContain('routes[4].path: "/" is listed twice');
  });

  it("refuses a route on a surface the plan does not have, or with a bad path", () => {
    const plan = valid();
    plan.surfaces = ["public", "app"];
    plan.routes.push({ path: "no-slash", kind: "page", surface: "public", purpose: "x" });
    const errors = errorsOf(plan);
    expect(errors).toContain('routes[3].surface: "admin" is not one of the plan\'s surfaces');
    expect(errors).toContain(
      'routes[4].path: "no-slash" is not a route path: it must start with "/"',
    );
  });

  it("refuses a question whose recommendation is not one of its options", () => {
    const plan = valid();
    (plan.questions[0] as { recommended: string }).recommended = "magic";
    expect(errorsOf(plan)).toContain('questions[0].recommended: "magic" is not one of its options');
  });

  it("refuses more than seven questions", () => {
    const plan = valid();
    const one = plan.questions[0];
    if (one === undefined) throw new Error("fixture");
    plan.questions = Array.from({ length: 8 }, (_, i) => ({ ...one, id: `q${i}` }));
    expect(errorsOf(plan)).toContain("questions: expected 2 to 7, got 8");
  });

  it("refuses overlong text, so a reply cannot flood the page", () => {
    const plan = valid();
    plan.message = "x".repeat(5_000);
    expect(errorsOf(plan)).toContain("message: longer than 2000 characters");
  });
});

describe("plan: validatePlan, partial", () => {
  it("names every missing field, so the fallback note can say what was wrong", () => {
    const { routes: _routes, questions: _questions, ...rest } = valid();
    expect(errorsOf(rest)).toEqual(["routes: missing", "questions: missing"]);
  });

  it("a partly filled entity is refused with the path of each gap", () => {
    const plan = valid() as unknown as { entities: Record<string, unknown>[] };
    plan.entities[0] = { name: "Item" };
    expect(errorsOf(plan)).toEqual([
      "entities[0].fields: missing",
      "entities[0].relations: missing",
    ]);
  });
});

describe("plan: validateRoute and validateEntity, for edits from the blueprint", () => {
  it("validates one route against the surfaces", () => {
    expect(
      validateRoute({ path: "/sell", kind: "page", surface: "app", purpose: "Sell" }, ["app"]),
    ).toEqual({
      ok: true,
      value: { path: "/sell", kind: "page", surface: "app", purpose: "Sell" },
    });
    expect(
      validateRoute({ path: "sell", kind: "page", surface: "app", purpose: "" }, ["app"]).ok,
    ).toBe(false);
  });

  it("validates one entity against the other entity names", () => {
    const entity = {
      name: "Watch",
      fields: [{ name: "note", type: "text", required: false }],
      relations: [{ kind: "belongs-to", entity: "Item" }],
    };
    expect(validateEntity(entity, ["Item"]).ok).toBe(true);
    expect(validateEntity(entity, ["Bid"]).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Review 1: names and paths step 4 turns into code, the same rules as the build tools
// ---------------------------------------------------------------------------

describe("plan: names and paths that are unsafe for code generation", () => {
  function withEntity(name: string, field = "title"): unknown {
    const plan = valid();
    (plan.entities[0] as { name: string }).name = name;
    (plan.entities[0]?.fields[0] as { name: string }).name = field;
    plan.entities[1]?.relations.splice(0);
    return plan;
  }

  it("refuses entity names that are reserved words or global constructors", () => {
    for (const name of [
      "Object",
      "Array",
      "Function",
      "Class",
      "Promise",
      "Map",
      "Date",
      "Error",
    ]) {
      const errors = errorsOf(withEntity(name));
      expect(errors.some((e) => e.startsWith(`entities[0].name: "${name}"`))).toBe(true);
      expect(validateEntity({ name, fields: [], relations: [] }, []).ok).toBe(false);
    }
  });

  it("refuses field names that are reserved words, prototype keys or automatic fields", () => {
    for (const field of [
      "delete",
      "class",
      "constructor",
      "prototype",
      "__proto__",
      "id",
      "createdAt",
      "updatedAt",
    ]) {
      const errors = errorsOf(withEntity("Item", field));
      expect(errors.some((e) => e.startsWith("entities[0].fields[0].name:"))).toBe(true);
    }
  });

  it("refuses route paths the router or the build tools would not accept", () => {
    for (const path of [
      "/lots/[id",
      "/lots/id]",
      "/lots/[id]x",
      "/lots/[]",
      "/lots/[...]",
      "/lots/[1x]",
      "/lots/[class]",
      "/lots/[id]/[id]",
      "/docs/[...slug]/more",
      "/.git",
      "/.env",
      "/.well-known/x",
      "/_layout",
      "/a/_private",
      "/node_modules/x",
      "/__proto__",
      "/a/../b",
      "/a/./b",
      "/a//b",
      "/a/",
      "/a\\b",
      "/a/index",
    ]) {
      const route = { path, kind: "page", surface: "public", purpose: "x" };
      expect({ path, ok: validateRoute(route, ["public"]).ok }).toEqual({ path, ok: false });
    }
  });

  it("accepts plain, [param] and last [...rest] segments", () => {
    for (const path of ["/", "/lots", "/lots/[id]", "/docs/[...slug]", "/sell/lots/[lotId]/edit"]) {
      const route = { path, kind: "page", surface: "public", purpose: "x" };
      expect({ path, ok: validateRoute(route, ["public"]).ok }).toEqual({ path, ok: true });
    }
  });
});
