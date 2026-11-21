import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type ClaudePlan,
  PLAN_JSON_SCHEMA,
  PLAN_LIMITS,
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

const LENIENT = { lenient: true } as const;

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

  it("refuses an overlong name or id, which cannot be cut safely", () => {
    const plan = valid();
    (plan.entities[0] as { name: string }).name = `I${"x".repeat(80)}`;
    (plan.questions[0] as { id: string }).id = "q".repeat(80);
    const errors = errorsOf(plan);
    expect(errors).toContain("entities[0].name: longer than 60 characters");
    expect(errors).toContain("questions[0].id: longer than 60 characters");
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

// ---------------------------------------------------------------------------
// Studio onboarding stuck: the schema states every limit, and an over-long list is trimmed
// ---------------------------------------------------------------------------

type SchemaNode = {
  maxItems?: number;
  maxLength?: number;
  description?: string;
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
};

function at(path: string[]): SchemaNode {
  let node = PLAN_JSON_SCHEMA as SchemaNode;
  for (const key of path) {
    const next = key === "[]" ? node.items : node.properties?.[key];
    if (next === undefined) throw new Error(`no schema at ${path.join(".")}`);
    node = next;
  }
  return node;
}

describe("plan: the schema Claude receives states every limit the validator holds", () => {
  const lists: [string[], number][] = [
    [["surfaces"], PLAN_LIMITS.surfaces],
    [["capabilities"], PLAN_LIMITS.capabilities],
    [["entities"], PLAN_LIMITS.entities],
    [["entities", "[]", "fields"], PLAN_LIMITS.fields],
    [["entities", "[]", "relations"], PLAN_LIMITS.relations],
    [["routes"], PLAN_LIMITS.routes],
    [["flows"], PLAN_LIMITS.flows],
    [["flows", "[]", "steps"], PLAN_LIMITS.steps],
    [["questions"], PLAN_LIMITS.questions],
    [["questions", "[]", "options"], PLAN_LIMITS.options],
    [["assumptions"], PLAN_LIMITS.assumptions],
  ];
  for (const [path, max] of lists) {
    it(`${path.join(".")}: maxItems ${max}, and says so in words`, () => {
      const node = at(path);
      expect(node.maxItems).toBe(max);
      expect(node.description).toContain(`At most ${max}`);
    });
  }

  it("assumptions: says what to do when adding one past the limit", () => {
    expect(at(["assumptions"]).description).toContain("drop or merge the least important");
  });

  it("every text has its maxLength", () => {
    expect(at(["appName"]).maxLength).toBe(PLAN_LIMITS.appName);
    expect(at(["message"]).maxLength).toBe(PLAN_LIMITS.message);
    expect(at(["assumptions", "[]"]).maxLength).toBe(PLAN_LIMITS.assumption);
    expect(at(["entities", "[]", "name"]).maxLength).toBe(PLAN_LIMITS.name);
    expect(at(["entities", "[]", "fields", "[]", "name"]).maxLength).toBe(PLAN_LIMITS.name);
    expect(at(["routes", "[]", "path"]).maxLength).toBe(PLAN_LIMITS.path);
    expect(at(["routes", "[]", "purpose"]).maxLength).toBe(PLAN_LIMITS.purpose);
    expect(at(["flows", "[]", "steps", "[]"]).maxLength).toBe(PLAN_LIMITS.step);
    expect(at(["questions", "[]", "id"]).maxLength).toBe(PLAN_LIMITS.id);
    expect(at(["questions", "[]", "question"]).maxLength).toBe(PLAN_LIMITS.question);
    expect(at(["questions", "[]", "why"]).maxLength).toBe(PLAN_LIMITS.why);
    expect(at(["questions", "[]", "options", "[]", "label"]).maxLength).toBe(PLAN_LIMITS.label);
  });
});

describe("plan: validatePlan trims a list longer than its limit instead of failing the turn", () => {
  it("13 assumptions: the first 12 are kept", () => {
    const plan = valid();
    plan.assumptions = Array.from({ length: 13 }, (_, i) => `Assumption ${i + 1}`);
    const result = validatePlan(plan, LENIENT);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.plan.assumptions).toEqual(plan.assumptions.slice(0, 12));
  });

  it("8 questions: the first 7 are kept", () => {
    const plan = valid();
    const one = plan.questions[0];
    if (one === undefined) throw new Error("fixture");
    plan.questions = Array.from({ length: 8 }, (_, i) => ({ ...one, id: `q${i}` }));
    const result = validatePlan(plan, LENIENT);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.plan.questions.map((q) => q.id)).toEqual([
      "q0",
      "q1",
      "q2",
      "q3",
      "q4",
      "q5",
      "q6",
    ]);
  });

  it("6 options: 5 are kept, the recommended one among them", () => {
    const plan = valid();
    const options = Array.from({ length: 6 }, (_, i) => ({ id: `o${i}`, label: `Option ${i}` }));
    plan.questions[0] = {
      ...(plan.questions[0] as ClaudePlan["questions"][number]),
      options,
      recommended: "o5",
    };
    const result = validatePlan(plan, LENIENT);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const kept = result.plan.questions[0]?.options.map((o) => o.id);
    expect(kept).toEqual(["o0", "o1", "o2", "o3", "o5"]);
    expect(result.plan.questions[0]?.recommended).toBe("o5");
  });

  it("too many entities: the first are kept, and relations to a dropped one go with it", () => {
    const plan = valid();
    const extra = Array.from({ length: PLAN_LIMITS.entities }, (_, i) => ({
      name: `Thing${i}`,
      fields: [],
      relations: [],
    }));
    // Item and Bid stay first; the last extra entity falls past the limit.
    plan.entities = [...plan.entities, ...extra];
    (plan.entities[1] as ClaudePlan["entities"][number]).relations.push({
      kind: "has-many",
      entity: `Thing${PLAN_LIMITS.entities - 1}`,
    });
    const result = validatePlan(plan, LENIENT);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.plan.entities).toHaveLength(PLAN_LIMITS.entities);
    expect(result.plan.entities[1]?.relations).toEqual([{ kind: "belongs-to", entity: "Item" }]);
  });

  it("too many fields, relations, routes, flows, steps, surfaces and capabilities: trimmed", () => {
    const plan = valid();
    const item = plan.entities[0] as ClaudePlan["entities"][number];
    item.fields = Array.from({ length: PLAN_LIMITS.fields + 3 }, (_, i) => ({
      name: `field${i}`,
      type: "text" as const,
      required: false,
    }));
    plan.routes = Array.from({ length: PLAN_LIMITS.routes + 2 }, (_, i) => ({
      path: `/page${i}`,
      kind: "page" as const,
      surface: "public" as const,
      purpose: "A page",
    }));
    plan.flows = Array.from({ length: PLAN_LIMITS.flows + 1 }, (_, i) => ({
      name: `Flow ${i}`,
      purpose: "A flow",
      steps: Array.from({ length: PLAN_LIMITS.steps + 4 }, (_, j) => `Step ${j}`),
    }));
    const result = validatePlan(plan, LENIENT);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.plan.entities[0]?.fields).toHaveLength(PLAN_LIMITS.fields);
    expect(result.plan.routes).toHaveLength(PLAN_LIMITS.routes);
    expect(result.plan.flows).toHaveLength(PLAN_LIMITS.flows);
    expect(result.plan.flows[0]?.steps).toHaveLength(PLAN_LIMITS.steps);
  });

  it("overlong prose is cut to its limit, so it still cannot flood the page", () => {
    const plan = valid();
    plan.message = "x".repeat(5_000);
    plan.assumptions = ["y".repeat(1_000)];
    (plan.routes[0] as { purpose: string }).purpose = "z".repeat(1_000);
    const result = validatePlan(plan, LENIENT);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.plan.message.length).toBeLessThanOrEqual(PLAN_LIMITS.message);
    expect(result.plan.message.endsWith("…")).toBe(true);
    expect(result.plan.assumptions[0]?.length).toBeLessThanOrEqual(PLAN_LIMITS.assumption);
    expect(result.plan.routes[0]?.purpose.length).toBeLessThanOrEqual(PLAN_LIMITS.purpose);
  });

  it("a shape error is still a failed turn", () => {
    const plan = valid() as unknown as Record<string, unknown>;
    plan.assumptions = Array.from({ length: 13 }, () => 42);
    expect(errorsOf(plan, LENIENT)).toContain("assumptions[0]: expected text");
  });

  it("strict by default, for anything read back from a file: over a limit is refused", () => {
    const plan = valid();
    plan.assumptions = Array.from({ length: 13 }, (_, i) => `Assumption ${i + 1}`);
    expect(errorsOf(plan)).toContain("assumptions: more than 12");
    const one = plan.questions[0];
    if (one === undefined) throw new Error("fixture");
    plan.questions = Array.from({ length: 8 }, (_, i) => ({ ...one, id: `q${i}` }));
    expect(errorsOf(plan)).toContain("questions: expected 2 to 7, got 8");
    plan.message = "x".repeat(5_000);
    expect(errorsOf(plan)).toContain("message: longer than 2000 characters");
  });

  it("an edit from the blueprint stays strict: overlong text is refused, not cut", () => {
    const route = { path: "/sell", kind: "page", surface: "app", purpose: "p".repeat(1_000) };
    expect(validateRoute(route, ["app"]).ok).toBe(false);
  });
});
