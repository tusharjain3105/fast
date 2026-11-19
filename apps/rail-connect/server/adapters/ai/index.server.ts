// The planner's judgement: ranking the engine's options and saying why, in plain words. It
// never adds an option (spec 8). A language model does it when one is configured, through any
// OpenAI-compatible endpoint (OpenRouter, OpenAI, Groq, a local Ollama or vLLM...), so the
// vendor is three environment variables; the rules planner answers otherwise, and whenever the
// model fails.
import type { Itinerary } from "../../domain/planner/types";
import { llmPlanner } from "./llm.server";
import { rulesPlanner } from "./rules";

export type Preference = "fastest" | "cheapest" | "fewest-changes";

export interface Judged {
  id: string;
  /** A few words on the card: "Cheapest with seats". */
  reason: string;
  /** One or two sentences under the legs. */
  explanation: string;
}

export interface Judgement {
  rankedBy: "ai" | "rules";
  options: Judged[];
}

export interface Planner {
  judge(itineraries: readonly Itinerary[], prefs: { prefer: Preference }): Promise<Judgement>;
}

export { llmPlanner };

/** The model when LLM_BASE_URL, LLM_API_KEY and LLM_MODEL are all set, else the rules. */
export function plannerFromEnv(env: Record<string, string | undefined>): Planner {
  const baseUrl = env.LLM_BASE_URL ?? "";
  const apiKey = env.LLM_API_KEY ?? "";
  const model = env.LLM_MODEL ?? "";
  if (baseUrl === "" || apiKey === "" || model === "") return rulesPlanner;
  return llmPlanner({ baseUrl, apiKey, model });
}

export function planner(): Planner {
  return plannerFromEnv(process.env);
}
