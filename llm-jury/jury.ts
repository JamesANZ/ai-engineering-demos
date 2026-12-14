#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title LLM jury
 * @notice Rank candidate answers by asking several judges, then trust the judges who agree with each other.
 *
 * Usage:
 *   node --experimental-strip-types jury.ts example.json --mock
 *   node --experimental-strip-types jury.ts example.json
 *   node --experimental-strip-types jury.ts example.json --out results.json
 *
 * Every unordered pair is shown to every judge twice, with the answers swapped.
 * Averaging those two probabilities cancels a judge who simply prefers the first box.
 * The Bradley-Terry fit then gives reliable judges more say. See btsigma.ts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { averageBaseline, fitBTSigma } from "./btsigma.ts";
import { judgesFromEnv, mockJudges } from "./judges.ts";
import type { Candidate, Judge, JuryInput, PairObservation } from "./types.ts";

interface CliOptions {
  file: string;
  mock: boolean;
  outFile: string | null;
}

interface PairJob {
  i: number;
  j: number;
  judgeIndex: number;
}

/**
 * @notice Read flags. The first argument that is not a flag is the input file.
 */
function parseArgs(argv: string[]): CliOptions {
  const file = argv.find((arg) => !arg.startsWith("--"));
  if (!file) {
    console.error(
      "Usage: node --experimental-strip-types jury.ts <input.json> [--mock] [--out results.json]",
    );
    process.exit(1);
  }
  const outFlag = argv.indexOf("--out");
  const outFile = outFlag >= 0 ? (argv[outFlag + 1] ?? null) : null;
  if (outFlag >= 0 && !outFile) {
    console.error("--out needs a file path.");
    process.exit(1);
  }
  return { file, mock: argv.includes("--mock"), outFile };
}

/**
 * @notice Check the JSON has a prompt, a rubric, and at least two candidates with text.
 */
function readInput(file: string): JuryInput {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`${file} must be a JSON object.`);
  }
  const record = parsed as Partial<JuryInput>;
  if (
    typeof record.prompt !== "string" ||
    typeof record.rubric !== "string" ||
    !Array.isArray(record.candidates)
  ) {
    throw new Error(`${file} needs "prompt", "rubric", and "candidates".`);
  }
  if (record.candidates.length < 2) {
    throw new Error("Need at least 2 candidates.");
  }
  for (const candidate of record.candidates) {
    if (
      typeof candidate?.id !== "string" ||
      typeof candidate.text !== "string"
    ) {
      throw new Error("Each candidate needs an id and text.");
    }
  }
  return {
    prompt: record.prompt,
    rubric: record.rubric,
    candidates: record.candidates,
  };
}

/**
 * @notice Every unordered pair, once per judge. Order is handled inside the job, not by duplicating jobs.
 */
function buildJobs(candidateCount: number, judgeCount: number): PairJob[] {
  const jobs: PairJob[] = [];
  for (let i = 0; i < candidateCount; i++) {
    for (let j = i + 1; j < candidateCount; j++) {
      for (let judgeIndex = 0; judgeIndex < judgeCount; judgeIndex++) {
        jobs.push({ i, j, judgeIndex });
      }
    }
  }
  return jobs;
}

/**
 * @notice Run async work with a fixed number of jobs in flight.
 * @param items The work items.
 * @param limit How many may run at once. Extra items wait.
 * @param fn What to do with one item. Its return value keeps the original order.
 */
async function runPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await fn(items[index] as T);
      }
    }),
  );

  return results;
}

/**
 * @notice Ask one judge about one pair in both orders, then average.
 * @dev pAB is P(i is better) when i is shown first.
 *      pBA is P(j is better) when j is shown first, so 1 - pBA is P(i is better) when i is shown second.
 *      The average is the order-corrected probability that i beats j.
 * @return The observation, or null when that judge call failed. Failures are printed and skipped.
 */
async function judgePair(
  job: PairJob,
  judges: Judge[],
  candidates: Candidate[],
  task: string,
  rubric: string,
): Promise<PairObservation | null> {
  const judge = judges[job.judgeIndex];
  const left = candidates[job.i];
  const right = candidates[job.j];
  if (!judge || !left || !right) return null;

  try {
    const probabilityIShownFirst = await judge.compare(
      task,
      rubric,
      left.text,
      right.text,
    );
    const probabilityJShownFirst = await judge.compare(
      task,
      rubric,
      right.text,
      left.text,
    );
    const probabilityIWins =
      (probabilityIShownFirst + (1 - probabilityJShownFirst)) / 2;
    return {
      i: job.i,
      j: job.j,
      judge: job.judgeIndex,
      p: probabilityIWins,
      raw: [probabilityIShownFirst, probabilityJShownFirst],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `\n[${judge.name}] failed on ${left.id} vs ${right.id}: ${message}`,
    );
    return null;
  }
}

/**
 * @notice How far a judge's two orderings disagree, on average.
 * @dev Near 0 means the judge gave the same answer when the boxes were swapped.
 *      The mock position-biased judge lands well above 0.
 * @return One gap per judge, or null if that judge produced no usable verdicts.
 */
function positionGaps(
  observations: PairObservation[],
  judgeCount: number,
): Array<number | null> {
  return Array.from({ length: judgeCount }, (_, judgeIndex) => {
    const mine = observations.filter(
      (observation) => observation.judge === judgeIndex,
    );
    if (mine.length === 0) return null;
    const total = mine.reduce((sum, observation) => {
      const [whenIFirst, whenJFirst] = observation.raw;
      return sum + Math.abs(whenIFirst - (1 - whenJFirst));
    }, 0);
    return total / mine.length;
  });
}

/**
 * @notice Hidden qualities for mock mode, keyed by answer text so the judge can look them up.
 * @dev Candidates without mockQuality get a small negative default so they still have an order.
 */
function mockQualityByText(candidates: Candidate[]): Record<string, number> {
  return Object.fromEntries(
    candidates.map((candidate, index) => [
      candidate.text,
      candidate.mockQuality ?? -index,
    ]),
  );
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const input = readInput(options.file);
  const judges = options.mock
    ? mockJudges(mockQualityByText(input.candidates))
    : judgesFromEnv();
  const jobs = buildJobs(input.candidates.length, judges.length);
  const concurrency = Number(process.env.CONCURRENCY || 4);

  console.error(
    `${input.candidates.length} candidates, ${judges.length} judges, ${jobs.length * 2} judge calls`,
  );

  let finished = 0;
  const observations = (
    await runPool(jobs, concurrency, async (job) => {
      const observation = await judgePair(
        job,
        judges,
        input.candidates,
        input.prompt,
        input.rubric,
      );
      finished += 1;
      process.stderr.write(`\r${finished}/${jobs.length} pairs judged`);
      return observation;
    })
  ).filter(
    (observation): observation is PairObservation => observation !== null,
  );
  console.error("");

  if (observations.length === 0) {
    throw new Error("Every judge call failed, so there is nothing to rank.");
  }

  const { scores, discriminators } = fitBTSigma(
    observations,
    input.candidates.length,
    judges.length,
  );
  const baseline = averageBaseline(observations, input.candidates.length);
  const gaps = positionGaps(observations, judges.length);

  const ranking = input.candidates
    .map((candidate, index) => ({
      id: candidate.id,
      btScore: Number((scores[index] ?? 0).toFixed(3)),
      avgWinProb: Number((baseline[index] ?? 0).toFixed(3)),
    }))
    .sort((left, right) => right.btScore - left.btScore);

  const judgeReport = judges.map((judge, index) => ({
    judge: judge.name,
    discriminator: Number((discriminators[index] ?? 0).toFixed(3)),
    orderInconsistency:
      gaps[index] == null ? null : Number(gaps[index].toFixed(3)),
  }));

  console.log(
    "\nRanking (BT-sigma score, with simple averaging alongside for comparison):",
  );
  console.table(ranking);
  console.log(
    "Judge reliability (higher discriminator = more trusted; orderInconsistency near 0 is good):",
  );
  console.table(judgeReport);

  if (options.outFile) {
    writeFileSync(
      options.outFile,
      JSON.stringify({ ranking, judges: judgeReport, observations }, null, 2),
    );
    console.error(`Wrote ${options.outFile}`);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
});
