// PRD-154 FR6: what a planning turn reads on stdin. Turns keep no session, so each prompt carries
// the whole context: the description, what the user attached or pointed at, and on later turns
// the current plan (the user's own edits included) and the answers not yet applied.

import { resolveAnswers } from "./ui/onboarding/graph";
import { blueprintOf, type PlanDoc } from "./ui/onboarding/plan";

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
  ].join("\n\n");
}
