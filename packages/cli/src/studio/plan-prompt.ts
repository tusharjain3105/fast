// PRD-154 FR6: what a planning turn reads on stdin. Turns keep no session, so each prompt carries
// the whole context: the description, what the user attached or pointed at, and on later turns
// the current plan (the user's own edits included) and the answers not yet applied.

import { resolveAnswers } from "./ui/onboarding/graph";
import { blueprintOf, type PlanDoc, planLimitsNote } from "./ui/onboarding/plan";

export interface PromptAttachment {
  name: string;
  kind: "text" | "image";
  /** The text of a text attachment. */
  text?: string;
  /** App-relative path of an image attachment, for Read. */
  path?: string;
}

export interface FirstTurnInput {
  description: string;
  likeSite: string | null;
  attachments: readonly PromptAttachment[];
}

function fenced(text: string): string {
  // A fence the text cannot close early.
  let fence = "```";
  while (text.includes(fence)) fence += "`";
  return `${fence}\n${text}\n${fence}`;
}

function context(input: FirstTurnInput): string[] {
  const parts = ["The user's description of the app:", fenced(input.description)];
  if (input.likeSite !== null) {
    parts.push(
      `They like this site: ${input.likeSite}. You cannot open it. Use what you already know of it, if anything, for its structure and feel, and do not guess beyond that.`,
    );
  }
  for (const attachment of input.attachments) {
    if (attachment.kind === "text") {
      parts.push(`They attached a spec, "${attachment.name}":`, fenced(attachment.text ?? ""));
    } else {
      parts.push(
        `They attached a sketch, "${attachment.name}". Read it at ${attachment.path ?? ""} before planning.`,
      );
    }
  }
  return parts;
}

export function firstTurnPrompt(input: FirstTurnInput): string {
  return [
    "Plan this app. This is the first planning turn.",
    ...context(input),
    "Return the whole plan. Ask 2 to 7 domain questions, each with a recommended option.",
    planLimitsNote(),
  ].join("\n\n");
}

export function laterTurnPrompt(doc: PlanDoc, input: FirstTurnInput): string {
  const values = resolveAnswers(doc.answers, doc.prefill).values;
  const blueprint = blueprintOf(doc);
  const current = {
    appName: doc.appName,
    surfaces: values.surfaces,
    category: values.category,
    capabilities: values.capabilities,
    entities: blueprint.entities,
    routes: blueprint.routes,
    flows: blueprint.flows,
    assumptions: doc.assumptions,
  };
  const answered = doc.questions
    .filter((q) => q.answer !== null)
    .map((q) => {
      const answer = q.answer;
      let said = "decide later: keep the recommended option for now";
      if (answer !== null && "option" in answer) {
        said = q.options.find((o) => Object.is(o.id, answer.option))?.label ?? answer.option;
      } else if (answer !== null && "text" in answer) {
        said = answer.text;
      }
      return `- ${q.question} (${q.id}): ${said}`;
    });
  const open = doc.questions
    .filter((q) => q.answer === null)
    .map((q) => `- ${q.question} (${q.id})`);
  return [
    "Revise this app's plan. This is a later planning turn.",
    ...context(input),
    "The current plan, including the user's own edits. Keep everything they did not ask to change:",
    fenced(JSON.stringify(current, null, 2)),
    answered.length === 0 ? "No question is answered yet." : `Answered:\n${answered.join("\n")}`,
    open.length === 0 ? "No question is open." : `Still open:\n${open.join("\n")}`,
    `New from the user, not yet in the plan:\n${doc.pending.map((p) => `- ${p}`).join("\n")}`,
    "Return the whole revised plan. In questions, return only the open ones (same ids) and any new one these answers raise, at most 7, possibly none. In message, say what changed in 1 or 2 sentences.",
    planLimitsNote(),
  ].join("\n\n");
}

// ---------------------------------------------------------------------------
// PRD-154 step 5: Project settings' re-describe
// ---------------------------------------------------------------------------

/** The app as Studio sees it: its plan, and what its files hold. */
export interface CurrentApp {
  appName: string;
  category: string | null;
  surfaces: string[];
  capabilities: string[];
  entities: { name: string; fields: string[] }[];
  routes: string[];
  flows: string[];
}

export interface RedescribeInput {
  original: string;
  earlier: readonly string[];
  added: string;
  current: CurrentApp;
}

export const REDESCRIBE_MARKER = "This is a re-describe planning turn.";

export function redescribePrompt(input: RedescribeInput): string {
  return [
    `Propose what to add to an app that already exists. ${REDESCRIBE_MARKER}`,
    "The app's original description:",
    fenced(input.original === "" ? "(none: the app was made without Studio)" : input.original),
    ...(input.earlier.length === 0
      ? []
      : ["Added to it since:", fenced(input.earlier.map((e) => `- ${e}`).join("\n"))]),
    "What the user adds now:",
    fenced(input.added),
    "The app as it is now, from its plan and its files (you may Read, Glob and Grep the app's files to check):",
    fenced(JSON.stringify(input.current, null, 2)),
    [
      "Return the plan schema holding only what is new: entities, routes and flows the app does",
      "not have yet. Never repeat, change or remove an existing one; a new entity may relate to an",
      "existing entity by its name. surfaces, category and capabilities describe the whole app",
      "after this change, existing ones included. appName is the app's current name. Ask 0 to 7",
      "questions, only about the new part, each with a recommended option. In message, say what",
      "you propose to add in 1 or 2 sentences. Assumptions are only about the new part.",
    ].join(" "),
  ].join("\n\n");
}
