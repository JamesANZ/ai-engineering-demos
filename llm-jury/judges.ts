/**
 * @title Judge adapters
 * @notice Turns API keys into judges, or builds fake judges so the jury can run with no keys.
 * @dev Every judge returns P(A is better than B). Real judges are asked for JSON.
 *      The probability is clipped into [0.01, 0.99] so one absolute verdict cannot dominate the fit.
 */
import { z } from "zod";
import type { Judge } from "./types.ts";

/** Providers this jury knows how to call. JUDGES entries must be one of these. */
const PROVIDER = {
  anthropic: "anthropic",
  openai: "openai",
  gemini: "gemini",
} as const;

type ProviderName = (typeof PROVIDER)[keyof typeof PROVIDER];

function isProvider(value: string): value is ProviderName {
  return (Object.values(PROVIDER) as string[]).includes(value);
}

const SYSTEM_PROMPT = `You are an impartial evaluator. Compare two candidate responses to the same task using the rubric.
Ignore response length and the order of presentation. Think briefly, then answer ONLY with JSON on the last line:
{"prob_a_better": <number between 0 and 1>}`;

/**
 * @notice The user message every provider sends. A and B are labelled so the judge can point at one.
 */
function comparisonPrompt(
  task: string,
  rubric: string,
  responseA: string,
  responseB: string,
): string {
  return [
    "TASK:",
    task,
    "",
    "RUBRIC:",
    rubric,
    "",
    "=== RESPONSE A ===",
    responseA,
    "",
    "=== RESPONSE B ===",
    responseB,
    "",
    "How likely is it that A is better than B under the rubric?",
  ].join("\n");
}

/**
 * @notice Read `prob_a_better` from a judge reply.
 * @dev Uses the last match, so a judge that thinks out loud and then prints JSON still works.
 *      Values are clipped away from 0 and 1. A claimed certainty of 1 would make the
 *      Bradley-Terry gradient vanish and treat that judge as infinitely sure.
 * @param text The raw model reply.
 * @return A probability in [0.01, 0.99].
 */
const ProbabilityReplySchema = z.object({
  prob_a_better: z.number(),
});

function parseProbability(text: string): number {
  const start = text.lastIndexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error(`Judge returned no probability: ${text.slice(0, 200)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error(`Judge returned no probability: ${text.slice(0, 200)}`);
  }
  const result = ProbabilityReplySchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Judge returned no probability: ${text.slice(0, 200)}`);
  }
  return Math.min(0.99, Math.max(0.01, result.data.prob_a_better));
}

/**
 * @notice POST JSON and return the parsed body, or throw with a short slice of the error text.
 */
async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`${url} -> ${response.status}: ${detail}`);
  }
  return (await response.json()) as unknown;
}

const AnthropicReplySchema = z.object({
  content: z.array(z.object({ text: z.string().optional() })).optional(),
});

const OpenAiReplySchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().optional() }).optional(),
      }),
    )
    .optional(),
});

const GeminiReplySchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(z.object({ text: z.string().optional() }))
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

/**
 * @notice Build a judge for one provider. The model argument overrides that provider's default.
 */
const providers: Record<ProviderName, (model?: string) => Judge> = {
  [PROVIDER.anthropic]: (
    model = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
  ) => ({
    name: `anthropic:${model}`,
    async compare(task, rubric, responseA, responseB) {
      const body = await postJson(
        "https://api.anthropic.com/v1/messages",
        {
          "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
          "anthropic-version": "2023-06-01",
        },
        {
          model,
          max_tokens: 800,
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: comparisonPrompt(task, rubric, responseA, responseB),
            },
          ],
        },
      );
      const reply = AnthropicReplySchema.parse(body);
      const text = (reply.content ?? [])
        .map((block) => block.text ?? "")
        .join("");
      return parseProbability(text);
    },
  }),

  /**
   * @dev Also works with any OpenAI-compatible server (OpenRouter, Together, local vLLM)
   *      when OPENAI_BASE_URL is set.
   */
  [PROVIDER.openai]: (model = process.env.OPENAI_MODEL || "gpt-4.1-mini") => ({
    name: `openai:${model}`,
    async compare(task, rubric, responseA, responseB) {
      const base = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
      const body = await postJson(
        `${base}/chat/completions`,
        { authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ""}` },
        {
          model,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
              role: "user",
              content: comparisonPrompt(task, rubric, responseA, responseB),
            },
          ],
        },
      );
      const reply = OpenAiReplySchema.parse(body);
      const text = reply.choices?.[0]?.message?.content ?? "";
      return parseProbability(text);
    },
  }),

  [PROVIDER.gemini]: (
    model = process.env.GEMINI_MODEL || "gemini-2.5-flash",
  ) => ({
    name: `gemini:${model}`,
    async compare(task, rubric, responseA, responseB) {
      const body = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        {
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [
            {
              role: "user",
              parts: [
                { text: comparisonPrompt(task, rubric, responseA, responseB) },
              ],
            },
          ],
        },
      );
      const reply = GeminiReplySchema.parse(body);
      const text = (reply.candidates?.[0]?.content?.parts ?? [])
        .map((part) => part.text ?? "")
        .join("");
      return parseProbability(text);
    },
  }),
};

/**
 * @notice Which providers have a key in the environment, if JUDGES is not set.
 * @return A comma-separated provider list such as "anthropic,openai".
 */
function detectProviders(): string {
  const found: ProviderName[] = [];
  if (process.env.ANTHROPIC_API_KEY) found.push(PROVIDER.anthropic);
  if (process.env.OPENAI_API_KEY) found.push(PROVIDER.openai);
  if (process.env.GEMINI_API_KEY) found.push(PROVIDER.gemini);
  if (found.length === 0) {
    throw new Error(
      "No API keys found. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY, or run with --mock.",
    );
  }
  return found.join(",");
}

/**
 * @notice Build the real jury from the environment.
 * @dev JUDGES selects providers and optional models:
 *      `anthropic:claude-sonnet-5-5,openai:gpt-4.1,gemini:gemini-2.5-flash`.
 *      If JUDGES is unset, every provider that has a key is used with its default model.
 * @return One judge per entry in JUDGES, in that order.
 */
export function judgesFromEnv(): Judge[] {
  const spec = process.env.JUDGES || detectProviders();
  return spec
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [providerName, ...modelParts] = entry.split(":");
      if (!providerName || !isProvider(providerName)) {
        throw new Error(
          `Unknown provider "${providerName ?? entry}". Use ${Object.values(PROVIDER).join(", ")}.`,
        );
      }
      const factory = providers[providerName];
      const model = modelParts.join(":") || undefined;
      return factory(model);
    });
}

/**
 * @notice Four simulated judges, so the ranking math can be tried without API keys.
 * @dev They all see the same hidden quality numbers, but they disagree in useful ways:
 *      a sharp judge, a noisy judge, a judge who always prefers the first answer, and a random judge.
 *      The position-biased judge adds a constant boost to A, which is whichever text was shown first.
 *      Noise is a hash of the judge and the two texts, so the same pair always gets the same wobble.
 * @param trueQuality Map from answer text to a hidden quality number. Missing texts count as 0.
 * @return The four mock judges, in a stable order.
 */
export function mockJudges(trueQuality: Record<string, number>): Judge[] {
  const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
  const clip = (probability: number): number =>
    Math.min(0.99, Math.max(0.01, probability));

  /**
   * @notice A unit interval from a hash, in [0, 1). Same key, same number, on every run.
   */
  const unit = (key: string): number => {
    let hash = 2166136261;
    for (const character of key) {
      hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    }
    return (hash >>> 0) / 4294967296;
  };
  const wobble = (key: string): number => unit(key) - 0.5;

  const makeJudge = (
    name: string,
    decide: (
      qualityA: number,
      qualityB: number,
      responseA: string,
      responseB: string,
    ) => number,
  ): Judge => ({
    name,
    async compare(_task, _rubric, responseA, responseB) {
      const qualityA = trueQuality[responseA] ?? 0;
      const qualityB = trueQuality[responseB] ?? 0;
      return clip(decide(qualityA, qualityB, responseA, responseB));
    },
  });

  const keyFor = (name: string, responseA: string, responseB: string): string =>
    `${name}\0${responseA}\0${responseB}`;

  return [
    makeJudge("mock:sharp", (qualityA, qualityB, responseA, responseB) =>
      sigmoid(
        3 * (qualityA - qualityB) +
          0.3 * wobble(keyFor("sharp", responseA, responseB)),
      ),
    ),
    makeJudge("mock:okay", (qualityA, qualityB, responseA, responseB) =>
      sigmoid(
        1 * (qualityA - qualityB) +
          wobble(keyFor("okay", responseA, responseB)),
      ),
    ),
    makeJudge("mock:position-biased", (qualityA, qualityB) =>
      sigmoid(0.8 * (qualityA - qualityB) + 1.5),
    ),
    makeJudge("mock:random", (_qualityA, _qualityB, responseA, responseB) =>
      unit(keyFor("random", responseA, responseB)),
    ),
  ];
}
