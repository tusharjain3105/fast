// A language model ranks and explains the engine's options over the OpenAI chat-completions
// API, which OpenRouter, OpenAI, Groq, Together, Ollama and vLLM all speak: switching vendor is
// a base URL, a key and a model name. Only timetable facts are sent, never passenger details.
import { z } from "zod";

import { formatRupees } from "../../../ui/format";
import type { Itinerary } from "../../domain/planner/types";
import type { Judged, Judgement, Planner, Preference } from "./index.server";
import { rulesPlanner } from "./rules";

export interface LlmConfig {
  /** Up to and including the API version, e.g. https://openrouter.ai/api/v1 */
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REASON = 60;
const MAX_EXPLANATION = 400;

const PREFERENCE: Record<Preference, string> = {
  fastest: "arrive as early as possible",
  cheapest: "pay as little as possible",
  "fewest-changes": "change trains as few times as possible",
};

const SYSTEM = [
  "You help a passenger of Indian Railways choose between journeys a timetable engine found.",
  "Rank every option you are given, best first, for the passenger's preference.",
  "A confirmed seat matters more than time or money: a waitlisted leg may never confirm, and RAC is a shared berth until it does.",
  "Weigh tight connections and road transfers as risks.",
  "Use only the ids you are given; never invent an option.",
  'Answer with JSON only: {"ranking":[{"id":"...","reason":"at most 6 words","explanation":"one or two plain sentences"}]}',
].join(" ");

const TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** What the model sees of one option: compact, and nothing about any passenger. */
function describe(option: Itinerary): unknown {
  return {
    id: option.id,
    kind: option.kind,
    departs: TIME.format(option.departs),
    arrives: TIME.format(option.arrives),
    hours: Math.round(option.durationMin / 6) / 10,
    farePerPerson: formatRupees(option.fare),
    risks: option.risks,
    roadTransfer:
      option.transfer === undefined
        ? undefined
        : { km: option.transfer.km, minutes: option.transfer.minutes },
    legs: option.legs.map((leg) => ({
      train: `${leg.train} ${leg.name}`,
      from: leg.fromCode,
      to: leg.toCode,
      departs: TIME.format(leg.departs),
      arrives: TIME.format(leg.arrives),
      class: leg.cls,
      seats: leg.seats.kind === "WL" ? `waitlist ${leg.seats.position}` : leg.seats.kind,
    })),
  };
}

const Answer = z.object({
  ranking: z.array(
    z.object({
      id: z.string(),
      reason: z.string().trim().min(1),
      explanation: z.string().trim().min(1),
    }),
  ),
});

const Completion = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

/** The JSON in a reply, with or without a Markdown fence around it. */
function parseContent(content: string): z.infer<typeof Answer> | null {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = Answer.safeParse(JSON.parse(content.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function ask(
  config: LlmConfig,
  itineraries: readonly Itinerary[],
  prefer: Preference,
): Promise<z.infer<typeof Answer> | null> {
  const response = await fetch(`${config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: JSON.stringify({
            preference: PREFERENCE[prefer],
            options: itineraries.map(describe),
          }),
        },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  if (!response.ok) {
    console.warn(`[planner] model answered ${response.status}; using the rules planner`);
    return null;
  }
  const completion = Completion.safeParse(await response.json());
  const answer = completion.success
    ? parseContent(completion.data.choices[0]?.message.content ?? "")
    : null;
  if (answer === null)
    console.warn("[planner] model reply was not the JSON asked for; using the rules planner");
  return answer;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export function llmPlanner(config: LlmConfig): Planner {
  return {
    async judge(itineraries, { prefer }): Promise<Judgement> {
      if (itineraries.length === 0) return { rankedBy: "ai", options: [] };
      const rules = await rulesPlanner.judge(itineraries, { prefer });
      let answer: z.infer<typeof Answer> | null;
      try {
        answer = await ask(config, itineraries, prefer);
      } catch (cause) {
        console.warn(
          `[planner] model unreachable (${cause instanceof Error ? cause.name : "error"}); using the rules planner`,
        );
        answer = null;
      }
      if (answer === null) return rules;

      // Only the engine's options, each once; any the model left out follow in the rules' order.
      const known = new Map(rules.options.map((option) => [option.id, option]));
      const options: Judged[] = [];
      for (const entry of answer.ranking) {
        if (!known.has(entry.id) || options.some((option) => option.id === entry.id)) continue;
        options.push({
          id: entry.id,
          reason: clip(entry.reason, MAX_REASON),
          explanation: clip(entry.explanation, MAX_EXPLANATION),
        });
      }
      for (const option of rules.options) {
        if (!options.some((chosen) => chosen.id === option.id)) options.push(option);
      }
      return { rankedBy: "ai", options };
    },
  };
}
