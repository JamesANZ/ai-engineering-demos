#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Spec gate
 * @notice Checks a task spec before an agent is allowed to run it, then records how the run went.
 *
 *   node --experimental-strip-types gate.ts check specs/good.json
 *   node --experimental-strip-types gate.ts outcome <specId> success|rework
 *   node --experimental-strip-types gate.ts stats
 *
 * Three layers, in order:
 *   1. Schema. Are the required fields present and the right shape? A miss is a hard reject.
 *   2. Reviewer. Are the filled-in fields actually checkable? Offline rules by default.
 *      An ANTHROPIC_API_KEY in the repo root .env asks Claude instead.
 *   3. Feedback. After a run, record success or rework. `stats` shows which warnings keep appearing,
 *      and which approved specs still needed rework.
 *
 * Every check and outcome is appended to feedback-log.jsonl in the current directory.
 */
import "../load-env.ts";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const LOG_FILE = "feedback-log.jsonl";

/**
 * @notice Text field. A missing value and a value of the wrong type get different messages.
 */
function requiredText(field: string, min: number): z.ZodString {
  return z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? `missing "${field}"`
          : `"${field}" must be text`,
    })
    .min(min, `"${field}" is too short (min ${min} chars)`);
}

/**
 * @notice List of strings. Item types are part of the same schema, so a list of numbers is a reject, not a crash.
 */
function requiredList(field: string, min: number): z.ZodArray<z.ZodString> {
  return z
    .array(z.string({ error: `"${field}" must be a list of strings` }), {
      error: (issue) =>
        issue.input === undefined
          ? `missing "${field}"`
          : `"${field}" must be a list`,
    })
    .min(min, `"${field}" needs at least ${min} item(s)`);
}

/**
 * @notice The form an agent spec must fill in.
 * @dev A missing, wrong-typed, or too-short field is a hard fail. goal is what "done"
 *      achieves, context is what the agent cannot guess, inputs say where the material
 *      lives, constraints are rules, outOfScope stops wandering, and acceptance criteria
 *      are the concrete checks. Criteria are the field that matters most, so they need two.
 */
const TaskSpecSchema = z.object({
  id: requiredText("id", 3),
  goal: requiredText("goal", 20),
  context: requiredText("context", 30),
  inputs: requiredList("inputs", 1),
  constraints: requiredList("constraints", 1),
  outOfScope: requiredList("outOfScope", 1),
  acceptanceCriteria: requiredList("acceptanceCriteria", 2),
});

/**
 * @notice Words that sound like a requirement but cannot be checked.
 * "The summary is good" passes a form and still tells an agent nothing.
 */
const VAGUE_WORDING =
  /\b(properly|appropriately|good|nice|better|clean|etc|as needed|and so on|reasonable|correctly|handle it)\b/i;

/**
 * @notice Signs that a sentence names something a reviewer could actually verify:
 * a number, a quantity, or a verb like "returns" or "lists".
 */
const TESTABLE_WORDING =
  /\b(\d+|must|every|all|none|no |exactly|at least|at most|within|returns?|contains?|lists?|matches|equals|cites?)\b/i;

/**
 * @notice What a check can decide. The log schema is built from these values.
 */
const CHECK_RESULT = {
  rejectedSchema: "rejected-schema",
  sentBack: "sent-back",
  approved: "approved",
} as const;

const CHECK_RESULTS = [
  CHECK_RESULT.rejectedSchema,
  CHECK_RESULT.sentBack,
  CHECK_RESULT.approved,
] as const;

type CheckResult = (typeof CHECK_RESULTS)[number];

/**
 * @notice How an approved run finished. Only legal after {@link CHECK_RESULT.approved}.
 */
const RUN_OUTCOME = {
  success: "success",
  rework: "rework",
} as const;

const RUN_OUTCOMES = [RUN_OUTCOME.success, RUN_OUTCOME.rework] as const;

type RunOutcome = (typeof RUN_OUTCOMES)[number];

const COMMAND = {
  check: "check",
  outcome: "outcome",
  stats: "stats",
} as const;

const LogEntrySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("check"),
    specId: z.string().optional(),
    result: z.enum(CHECK_RESULTS),
    issues: z.array(z.string()),
    at: z.string(),
  }),
  z.object({
    type: z.literal("outcome"),
    specId: z.string(),
    outcome: z.enum(RUN_OUTCOMES),
    at: z.string(),
  }),
]);

type LogEntry = z.infer<typeof LogEntrySchema>;
type CheckLog = Extract<LogEntry, { type: "check" }>;
type OutcomeLog = Extract<LogEntry, { type: "outcome" }>;

/**
 * @notice A spec that has already passed the schema, so the reviewer can read the fields as text and lists.
 */
type CompleteSpec = z.infer<typeof TaskSpecSchema>;

/**
 * @notice Layer 2, offline. Catch vague goals, uncheckable acceptance criteria, and inputs with no location.
 * @dev This is a word list, so it is easy to fool. It is the default so the demo runs without a key.
 *      The realistic reviewer is {@link llmReviewer}.
 * @return Clarifying questions. An empty list means the rules found nothing to send back.
 */
function ruleReviewer(spec: CompleteSpec): string[] {
  const issues: string[] = [];

  spec.acceptanceCriteria.forEach((criterion, index) => {
    const vague = criterion.match(VAGUE_WORDING);
    if (vague?.[0]) {
      issues.push(
        `Acceptance criterion ${index + 1} is vague ("${vague[0]}"). What exactly would you check?`,
      );
      return;
    }
    if (!TESTABLE_WORDING.test(criterion)) {
      issues.push(
        `Acceptance criterion ${index + 1} isn't obviously checkable: "${criterion}". How would a reviewer verify it?`,
      );
    }
  });

  const vagueGoal = spec.goal.match(VAGUE_WORDING);
  if (vagueGoal?.[0]) {
    issues.push(
      `The goal uses vague wording ("${vagueGoal[0]}"). Say what the result is for.`,
    );
  }

  for (const input of spec.inputs) {
    // A path, URL, or system name usually contains a slash, dot, or colon. "the lease" does not.
    if (!/[\/.:]/.test(input)) {
      issues.push(
        `Input "${input}" doesn't say where it lives (a path, link or system).`,
      );
    }
  }

  return issues;
}

const AnthropicReplySchema = z.object({
  content: z.array(z.object({ text: z.string().optional() })).optional(),
});

const ReviewSchema = z.object({
  issues: z.array(z.string()),
});

/**
 * @notice Layer 2, with a model. Ask Claude to judge the spec against a rubric and return questions.
 * @dev The reply is scanned for the outermost `{...}` so a model that wraps JSON in prose still parses.
 *      Requires ANTHROPIC_API_KEY. ANTHROPIC_MODEL overrides the default.
 * @return The model's list of issues. An empty list means it considers the spec ready.
 */
async function llmReviewer(spec: CompleteSpec): Promise<string[]> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
      max_tokens: 800,
      system: [
        "You review task specs before an AI agent executes them.",
        "Rubric: the goal is clear; context is sufficient for someone new; inputs say where they live;",
        "every acceptance criterion is concrete and checkable by a reviewer.",
        'Reply ONLY with JSON: {"issues": ["clarifying question or problem", ...]} using an empty list if the spec is ready.',
      ].join(" "),
      messages: [{ role: "user", content: JSON.stringify(spec, null, 2) }],
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Reviewer API ${response.status}: ${await response.text()}`,
    );
  }

  const reply = AnthropicReplySchema.parse(await response.json());
  const text = (reply.content ?? []).map((block) => block.text ?? "").join("");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error("Reviewer did not return JSON.");
  }

  let body: unknown;
  try {
    body = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("Reviewer did not return JSON.");
  }
  const reviewed = ReviewSchema.safeParse(body);
  if (!reviewed.success) {
    throw new Error('Reviewer JSON needs an "issues" list of strings.');
  }
  return reviewed.data.issues;
}

/**
 * @notice Read the feedback log. A missing file means nothing has been recorded yet.
 */
function readLog(): LogEntry[] {
  if (!existsSync(LOG_FILE)) return [];
  const entries: LogEntry[] = [];
  for (const line of readFileSync(LOG_FILE, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      console.error("Skipped a feedback-log line that is not JSON.");
      continue;
    }
    const result = LogEntrySchema.safeParse(parsed);
    if (!result.success) {
      console.error("Skipped a feedback-log line with an unexpected shape.");
      continue;
    }
    entries.push(result.data);
  }
  return entries;
}

/**
 * @notice Where one spec stands right now, read from the log.
 * @dev The log is a list of events. This is the only place that turns those events into a status.
 *      The latest check wins. A run outcome counts only when it was recorded after the approval
 *      that is still the latest check. An older rework does not stay "current" after a later success.
 */
type SpecStatus =
  | { phase: "unchecked" }
  | {
      phase: typeof CHECK_RESULT.rejectedSchema | typeof CHECK_RESULT.sentBack;
      issues: string[];
    }
  | { phase: typeof CHECK_RESULT.approved; run: RunOutcome | null };

function statusOf(specId: string, entries: LogEntry[]): SpecStatus {
  const checks = entries.filter(
    (entry): entry is CheckLog =>
      entry.type === "check" && entry.specId === specId,
  );
  const latest = checks[checks.length - 1];
  if (!latest) return { phase: "unchecked" };
  if (latest.result !== CHECK_RESULT.approved) {
    return { phase: latest.result, issues: latest.issues };
  }
  const outcomes = entries.filter(
    (entry): entry is OutcomeLog =>
      entry.type === "outcome" &&
      entry.specId === specId &&
      entry.at >= latest.at,
  );
  const latestOutcome = outcomes[outcomes.length - 1];
  return { phase: CHECK_RESULT.approved, run: latestOutcome?.outcome ?? null };
}

function isRunOutcome(value: string): value is RunOutcome {
  return (RUN_OUTCOMES as readonly string[]).includes(value);
}

/**
 * @notice Append one check or outcome. The timestamp is added here so callers cannot forget it.
 */
function log(entry: Omit<CheckLog, "at"> | Omit<OutcomeLog, "at">): void {
  appendFileSync(
    LOG_FILE,
    `${JSON.stringify({ ...entry, at: new Date().toISOString() })}\n`,
  );
}

/**
 * @notice Run layer 1, then layer 2. Exit 1 when the spec is rejected or sent back.
 */
async function checkSpec(file: string | undefined): Promise<void> {
  if (!file) {
    console.error(
      "Usage: node --experimental-strip-types gate.ts check <spec.json>",
    );
    process.exit(1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    console.error(`${file} is not valid JSON.`);
    process.exit(1);
  }
  const specId =
    typeof parsed === "object" &&
    parsed !== null &&
    "id" in parsed &&
    typeof parsed.id === "string"
      ? parsed.id
      : undefined;
  console.log(`\nChecking ${file} before an agent would be allowed to run it.`);
  console.log(`Spec: ${specId ?? "(no id)"}`);

  const checked = TaskSpecSchema.safeParse(parsed);
  if (!checked.success) {
    const schemaErrors = checked.error.issues.map((issue) => issue.message);
    console.log("LAYER 1 SCHEMA: REJECTED");
    for (const error of schemaErrors) console.log(`  x ${error}`);
    log({
      type: "check",
      specId,
      result: CHECK_RESULT.rejectedSchema,
      issues: schemaErrors,
    });
    process.exit(1);
  }
  console.log("LAYER 1 SCHEMA: ok, all required fields present");

  const complete = checked.data;
  const useLlm = Boolean(process.env.ANTHROPIC_API_KEY);
  const issues = useLlm ? await llmReviewer(complete) : ruleReviewer(complete);
  const reviewerName = useLlm ? "LLM" : "rules";

  if (issues.length > 0) {
    console.log(`LAYER 2 REVIEWER (${reviewerName}): SENT BACK with questions`);
    for (const question of issues) console.log(`  ? ${question}`);
    log({ type: "check", specId, result: CHECK_RESULT.sentBack, issues });
    process.exit(1);
  }

  console.log(
    `LAYER 2 REVIEWER (${reviewerName}): ok, spec is clear and testable`,
  );
  console.log(
    "\nAPPROVED. In a real system the agent would now run this spec end to end.",
  );
  console.log(
    `Afterwards record the result:  node --experimental-strip-types gate.ts outcome ${specId} success   (or rework)`,
  );
  log({ type: "check", specId, result: CHECK_RESULT.approved, issues: [] });
}

/**
 * @notice Layer 3 input. Record whether the agent run succeeded or had to be reworked.
 */
function recordOutcome(
  specId: string | undefined,
  outcome: string | undefined,
): void {
  if (!specId || !outcome || !isRunOutcome(outcome)) {
    console.error(
      "Usage: node --experimental-strip-types gate.ts outcome <specId> success|rework",
    );
    process.exit(1);
  }
  const status = statusOf(specId, readLog());
  if (status.phase !== CHECK_RESULT.approved) {
    console.error(
      `${specId} is ${status.phase}. Record an outcome only after a check approves the spec.`,
    );
    process.exit(1);
  }
  log({ type: "outcome", specId, outcome });
  console.log(
    `Recording how the run went: ${specId} -> ${outcome}. Later, \`stats\` uses this to see whether approved specs still needed rework.`,
  );
}

/**
 * @notice Layer 3 report. Which spec problems come up most, and which approved specs still needed rework.
 * @dev Issue text is grouped with quotes and digits stripped, so "criterion 1" and "criterion 2"
 *      count as the same kind of problem. Rework on an approved spec means the rubric missed something.
 */
function printStats(): void {
  const entries = readLog();
  const checks = entries.filter(
    (entry): entry is CheckLog => entry.type === "check",
  );
  const outcomes = entries.filter(
    (entry): entry is OutcomeLog => entry.type === "outcome",
  );
  const count = (result: CheckResult): number =>
    checks.filter((entry) => entry.result === result).length;

  const specIds = new Set<string>();
  for (const entry of entries) {
    if (entry.type === "check" && entry.specId) specIds.add(entry.specId);
    if (entry.type === "outcome") specIds.add(entry.specId);
  }
  const current = [...specIds].map((id) => ({
    id,
    status: statusOf(id, entries),
  }));

  console.log(
    "Feedback so far: which spec problems come up most, and which approved specs still needed rework.",
  );
  console.log(
    `Checks: ${checks.length}  approved ${count(CHECK_RESULT.approved)}, sent back ${count(CHECK_RESULT.sentBack)}, rejected ${count(CHECK_RESULT.rejectedSchema)}`,
  );

  const tally: Record<string, number> = {};
  for (const issue of checks.flatMap((entry) => entry.issues)) {
    const key = issue.replace(/".*?"/g, '"..."').replace(/\d+/g, "N");
    tally[key] = (tally[key] ?? 0) + 1;
  }

  console.log("\nMost common problems:");
  const ranked = Object.entries(tally)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5);
  if (ranked.length === 0) console.log("  (none recorded yet)");
  for (const [key, times] of ranked) console.log(`  ${times}x ${key}`);

  const rework = current
    .filter(
      (item) =>
        item.status.phase === CHECK_RESULT.approved &&
        item.status.run === RUN_OUTCOME.rework,
    )
    .map((item) => item.id);
  console.log(
    `\nRuns: ${outcomes.length}, rework needed on: ${rework.join(", ") || "none"}`,
  );
  console.log(
    "If approved specs still need rework, the rubric is missing something: tighten it.",
  );
}

const [command, firstArg, secondArg] = process.argv.slice(2);

if (command === COMMAND.check) {
  await checkSpec(firstArg);
} else if (command === COMMAND.outcome) {
  recordOutcome(firstArg, secondArg);
} else if (command === COMMAND.stats) {
  printStats();
} else {
  console.log(
    "Usage: node --experimental-strip-types gate.ts check <spec.json> | outcome <specId> success|rework | stats",
  );
}
