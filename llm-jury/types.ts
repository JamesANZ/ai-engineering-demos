/**
 * @title Jury types
 * @notice Shared shapes for candidates, judges, and the pairwise verdicts they produce.
 */

/**
 * @notice One answer the jury will rank against the others.
 */
export interface Candidate {
  /** Stable name printed in the ranking table. */
  id: string;
  /** The full answer text judges compare. */
  text: string;
  /**
   * @notice Hidden quality used only by `--mock`.
   * @dev Higher means the simulated judges treat this answer as better. Real judges ignore it.
   */
  mockQuality?: number;
}

/**
 * @notice The task file the jury reads.
 */
export interface JuryInput {
  /** The original task every candidate answered. */
  prompt: string;
  /** What "better" means for this task. */
  rubric: string;
  /** At least two answers to rank. */
  candidates: Candidate[];
}

/**
 * @notice One model (or one simulated judge) that can compare two answers.
 */
export interface Judge {
  /** Label printed in the reliability table, usually `provider:model`. */
  name: string;
  /**
   * @notice Estimate how likely response A is better than response B.
   * @dev Callers show each pair twice, swapping order, because some judges prefer
   *      whichever answer they see first. This method itself does not correct for that.
   * @param task The original task both responses answered.
   * @param rubric The rules the judge should apply.
   * @param responseA The answer shown first.
   * @param responseB The answer shown second.
   * @return A probability strictly between 0 and 1 that A is the better answer.
   */
  compare(
    task: string,
    rubric: string,
    responseA: string,
    responseB: string,
  ): Promise<number>;
}

/**
 * @notice One order-corrected comparison of two candidates by one judge.
 */
export interface PairObservation {
  /** Index of the candidate that `p` says is more likely to be better. */
  i: number;
  /** Index of the other candidate. */
  j: number;
  /** Index into the judge list. */
  judge: number;
  /**
   * @notice Estimated probability that candidate i beats candidate j, after averaging both presentation orders.
   */
  p: number;
  /**
   * @notice The two raw probabilities before averaging: [P(i wins when i is first), P(j wins when j is first)].
   * @dev The gap between `raw[0]` and `1 - raw[1]` is that judge's position bias on this pair.
   */
  raw: [number, number];
}

/**
 * @notice Knobs for the Bradley-Terry fit. Defaults are fine for a handful of candidates.
 */
export interface FitOptions {
  /** Gradient steps. A few thousand is enough for these tiny juries. */
  iters?: number;
  /** Adam step size. */
  lr?: number;
  /** Pulls quality scores toward zero so they do not drift off to infinity. */
  l2Scores?: number;
  /** Pulls judge discriminators toward 1 (their log toward zero) so a judge cannot become infinitely trusted. */
  l2Disc?: number;
}
