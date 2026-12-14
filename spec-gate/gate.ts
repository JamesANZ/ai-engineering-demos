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
 *      Set ANTHROPIC_API_KEY to ask Claude instead.
 *   3. Feedback. After a run, record success or rework. `stats` shows which warnings keep appearing,
 *      and which approved specs still needed rework.
 *
 * Every check and outcome is appended to feedback-log.jsonl in the current directory.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const LOG_FILE = "feedback-log.jsonl";

/**
 * @notice A task spec as read from JSON. Fields may be missing; that is what the schema check is for.
 */
interface TaskSpec {
  id?: unknown;
  goal?: unknown;
  context?: unknown;
  inputs?: unknown;
  constraints?: unknown;
  outOfScope?: unknown;
  acceptanceCriteria?: unknown;
}

interface FieldRule {
  type: "string" | "array";
  /** Minimum characters for text, or minimum items for a list. */
  min: number;
}

/**
 * @notice The form an agent spec must fill in.
 * @dev A missing or too-short field is a hard fail. The comments say why each field exists:
 *      goal is what "done" achieves, context is what the agent cannot guess, inputs say where
 *      the material lives, constraints are rules, outOfScope stops wandering, and acceptance
 *      criteria are the concrete checks. Criteria are the field that matters most, so they need two.
 */
const SCHEMA: Record<keyof TaskSpec, FieldRule> = {
  id: { type: "string", min: 3 },
  goal: { type: "string", min: 20 },
  context: { type: "string", min: 30 },
  inputs: { type: "array", min: 1 },
  constraints: { type: "array", min: 1 },
  outOfScope: { type: "array", min: 1 },
  acceptanceCriteria: { type: "array", min: 2 },
};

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

type CheckResult = "rejected-schema" | "sent-back" | "approved";

interface CheckLog {
  type: "check";
  specId: string | undefined;
  result: CheckResult;
  issues: string[];
  at: string;
}

interface OutcomeLog {
  type: "outcome";
  specId: string;
  outcome: "success" | "rework";
  at: string;
}

type LogEntry = CheckLog | OutcomeLog;

/**
 * @notice Layer 1. Confirm every required field is present, the right type, and long enough.
 * @param spec The parsed JSON. Extra fields are ignored. Missing ones are errors.
 * @return Human-readable errors. An empty list means the form is filled in.
 */
function checkSchema(spec: TaskSpec): string[] {
  const errors: string[] = [];

  for (const [field, rule] of Object.entries(SCHEMA) as Array<
    [keyof TaskSpec, FieldRule]
  >) {
    const value = spec[field];
    if (value === undefined || value === null) {
      errors.push(`missing "${field}"`);
      continue;
    }
    if (rule.type === "array" && !Array.isArray(value)) {
      errors.push(`"${field}" must be a list`);
      continue;
    }
    if (rule.type === "string" && typeof value !== "string") {
      errors.push(`"${field}" must be text`);
      continue;
    }
    const length =
      Array.isArray(value) || typeof value === "string" ? value.length : 0;
    if (length < rule.min) {
      errors.push(
        rule.type === "array"
          ? `"${field}" needs at least ${rule.min} item(s)`
          : `"${field}" is too short (min ${rule.min} chars)`,
      );
    }
  }

  return errors;
}

/**
 * @notice A spec that has already passed the schema, so the reviewer can read the fields as text and lists.
 */
interface CompleteSpec {
  id: string;
  goal: string;
  context: string;
  inputs: string[];
  constraints: string[];
  outOfScope: string[];
  acceptanceCriteria: string[];
}

/**
 * @notice Narrow a schema-valid spec to strings and string lists.
 * @dev The schema only checks type and length. This step refuses a list of numbers, which would
 *      otherwise crash the reviewer. Call it only after {@link checkSchema} returned no errors.
 */
function asCompleteSpec(spec: TaskSpec): CompleteSpec {
  const stringList = (value: unknown, field: string): string[] => {
    if (
      !Array.isArray(value) ||
      value.some((item) => typeof item !== "string")
    ) {
      throw new Error(`"${field}" must be a list of strings.`);
    }
    return value;
  };
  if (
    typeof spec.id !== "string" ||
    typeof spec.goal !== "string" ||
    typeof spec.context !== "string"
  ) {
    throw new Error("id, goal, and context must be text.");
  }
  return {
    id: spec.id,
    goal: spec.goal,
    context: spec.context,
    inputs: stringList(spec.inputs, "inputs"),
    constraints: stringList(spec.constraints, "constraints"),
    outOfScope: stringList(spec.outOfScope, "outOfScope"),
    acceptanceCriteria: stringList(
      spec.acceptanceCriteria,
      "acceptanceCriteria",
    ),
  };
}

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

interface AnthropicReply {
  content?: Array<{ text?: string }>;
}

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

  const reply = (await response.json()) as AnthropicReply;
  const text = (reply.content ?? []).map((block) => block.text ?? "").join("");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new Error("Reviewer did not return JSON.");
  }

  const parsed: unknown = JSON.parse(text.slice(start, end + 1));
  if (typeof parsed !== "object" || parsed === null || !("issues" in parsed)) {
    throw new Error('Reviewer JSON needs an "issues" list.');
  }
  const issues = (parsed as { issues: unknown }).issues;
  if (
    !Array.isArray(issues) ||
    issues.some((issue) => typeof issue !== "string")
  ) {
    throw new Error("Reviewer issues must be a list of strings.");
  }
  return issues;
}

/**
 * @notice Read the feedback log. A missing file means nothing has been recorded yet.
 */
function readLog(): LogEntry[] {
  if (!existsSync(LOG_FILE)) return [];
  return readFileSync(LOG_FILE, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LogEntry);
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

  const spec = JSON.parse(readFileSync(file, "utf8")) as TaskSpec;
  const specId = typeof spec.id === "string" ? spec.id : undefined;
  console.log(`\nSpec: ${specId ?? "(no id)"}`);

  const schemaErrors = checkSchema(spec);
  if (schemaErrors.length > 0) {
    console.log("LAYER 1 SCHEMA: REJECTED");
    for (const error of schemaErrors) console.log(`  x ${error}`);
    log({
      type: "check",
      specId,
      result: "rejected-schema",
      issues: schemaErrors,
    });
    process.exit(1);
  }
  console.log("LAYER 1 SCHEMA: ok, all required fields present");

  const complete = asCompleteSpec(spec);
  const useLlm = Boolean(process.env.ANTHROPIC_API_KEY);
  const issues = useLlm ? await llmReviewer(complete) : ruleReviewer(complete);
  const reviewerName = useLlm ? "LLM" : "rules";

  if (issues.length > 0) {
    console.log(`LAYER 2 REVIEWER (${reviewerName}): SENT BACK with questions`);
    for (const question of issues) console.log(`  ? ${question}`);
    log({ type: "check", specId, result: "sent-back", issues });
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
  log({ type: "check", specId, result: "approved", issues: [] });
}

/**
 * @notice Layer 3 input. Record whether the agent run succeeded or had to be reworked.
 */
function recordOutcome(
  specId: string | undefined,
  outcome: string | undefined,
): void {
  if (!specId || (outcome !== "success" && outcome !== "rework")) {
    console.error(
      "Usage: node --experimental-strip-types gate.ts outcome <specId> success|rework",
    );
    process.exit(1);
  }
  log({ type: "outcome", specId, outcome });
  console.log(`Recorded: ${specId} -> ${outcome}`);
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

  console.log(
    `Checks: ${checks.length}  approved ${count("approved")}, sent back ${count("sent-back")}, rejected ${count("rejected-schema")}`,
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

  const rework = outcomes
    .filter((entry) => entry.outcome === "rework")
    .map((entry) => entry.specId);
  console.log(
    `\nRuns: ${outcomes.length}, rework needed on: ${rework.join(", ") || "none"}`,
  );
  console.log(
    "If approved specs still need rework, the rubric is missing something: tighten it.",
  );
}

const [command, firstArg, secondArg] = process.argv.slice(2);

if (command === "check") {
  await checkSpec(firstArg);
} else if (command === "outcome") {
  recordOutcome(firstArg, secondArg);
} else if (command === "stats") {
  printStats();
} else {
  console.log(
    "Usage: node --experimental-strip-types gate.ts check <spec.json> | outcome <specId> success|rework | stats",
  );
}
