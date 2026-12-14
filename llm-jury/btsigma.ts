/**
 * @title Bradley-Terry jury fit
 * @notice Turns many "A is better than B" probabilities into one ranking, and a trust score per judge.
 * @dev Inspired by BT-sigma (arXiv 2602.16610). This is a small teaching implementation, not the paper's code.
 *
 * The model says:
 *
 *   P(candidate i beats candidate j, according to judge k) = sigmoid(a_k * (s_i - s_j))
 *
 * - s_i is the hidden quality of candidate i. Higher is better. Only differences matter, so we keep the average score at zero.
 * - a_k is how sharp judge k is. A large a_k means that judge's verdicts line up with the shared ranking.
 *   A judge near zero is almost random, so they barely move the ranking.
 *
 * No human labels are required. The fit only sees the judges' own probabilities.
 */
import type { FitOptions, PairObservation } from "./types.ts";

/**
 * @notice Squash any number into a probability between 0 and 1.
 * @param z The raw score difference, already scaled by the judge's sharpness.
 * @return A value near 1 when z is large and positive, near 0 when z is large and negative.
 */
function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/**
 * @notice Fit one quality score per candidate and one sharpness weight per judge.
 * @dev We maximise how well the model matches each judge's stated probability.
 *      For a verdict p and a model probability P, the useful error signal is (p - P).
 *      That signal nudges the winner's score up, the loser's score down, and the judge's
 *      sharpness up when they were confidently right about a real gap.
 *      Adam (the usual adaptive step-size method) takes those nudges.
 * @param observations Soft pairwise verdicts. `p` is P(i beats j) for that judge.
 * @param itemCount How many candidates there are. Scores are indexed the same way.
 * @param judgeCount How many judges there are. Discriminators are indexed the same way.
 * @param options Step count, learning rate, and how hard to pull scores and weights toward zero.
 * @return `scores` (mean zero) and `discriminators` (positive; higher means more trusted).
 */
export function fitBTSigma(
  observations: PairObservation[],
  itemCount: number,
  judgeCount: number,
  options: FitOptions = {},
): { scores: number[]; discriminators: number[] } {
  const { iters = 4000, lr = 0.05, l2Scores = 0.01, l2Disc = 0.1 } = options;
  const scores = new Array<number>(itemCount).fill(0);
  // Store the log of the discriminator so the weight itself stays positive.
  const logDiscriminator = new Array<number>(judgeCount).fill(0);

  const momentum = {
    scores: new Array<number>(itemCount).fill(0),
    logDiscriminator: new Array<number>(judgeCount).fill(0),
  };
  const velocity = {
    scores: new Array<number>(itemCount).fill(0),
    logDiscriminator: new Array<number>(judgeCount).fill(0),
  };
  const beta1 = 0.9;
  const beta2 = 0.999;
  const epsilon = 1e-8;

  /**
   * @notice Take one Adam step that increases the objective (gradient ascent).
   */
  const ascend = (
    key: "scores" | "logDiscriminator",
    parameters: number[],
    gradient: number[],
    step: number,
  ): void => {
    for (let index = 0; index < parameters.length; index++) {
      const slope = gradient[index] ?? 0;
      momentum[key][index] =
        beta1 * (momentum[key][index] ?? 0) + (1 - beta1) * slope;
      velocity[key][index] =
        beta2 * (velocity[key][index] ?? 0) + (1 - beta2) * slope ** 2;
      const correctedMomentum =
        (momentum[key][index] ?? 0) / (1 - beta1 ** step);
      const correctedVelocity =
        (velocity[key][index] ?? 0) / (1 - beta2 ** step);
      parameters[index] =
        (parameters[index] ?? 0) +
        (lr * correctedMomentum) / (Math.sqrt(correctedVelocity) + epsilon);
    }
  };

  for (let step = 1; step <= iters; step++) {
    // Start from the "pull toward zero" penalty, then add each verdict's nudge.
    const scoreGradient = scores.map((score) => -l2Scores * score);
    const discriminatorGradient = logDiscriminator.map(
      (value) => -l2Disc * value,
    );

    for (const observation of observations) {
      const sharpness = Math.exp(logDiscriminator[observation.judge] ?? 0);
      const qualityGap =
        (scores[observation.i] ?? 0) - (scores[observation.j] ?? 0);
      const modelProbability = sigmoid(sharpness * qualityGap);
      const error = observation.p - modelProbability;

      scoreGradient[observation.i] =
        (scoreGradient[observation.i] ?? 0) + sharpness * error;
      scoreGradient[observation.j] =
        (scoreGradient[observation.j] ?? 0) - sharpness * error;
      discriminatorGradient[observation.judge] =
        (discriminatorGradient[observation.judge] ?? 0) +
        error * sharpness * qualityGap;
    }

    ascend("scores", scores, scoreGradient, step);
    ascend("logDiscriminator", logDiscriminator, discriminatorGradient, step);

    // Adding the same constant to every score does not change any gap, so centre them.
    const mean = scores.reduce((total, score) => total + score, 0) / itemCount;
    for (let index = 0; index < itemCount; index++) {
      scores[index] = (scores[index] ?? 0) - mean;
    }
  }

  return {
    scores,
    discriminators: logDiscriminator.map((value) => Math.exp(value)),
  };
}

/**
 * @notice A simpler ranking: each candidate's average win probability, ignoring judge reliability.
 * @dev Printed next to the Bradley-Terry scores so you can see what the reliability weights changed.
 * @param observations The same pairwise verdicts passed to {@link fitBTSigma}.
 * @param itemCount How many candidates there are.
 * @return One number per candidate, between 0 and 1. 0.5 means no comparisons, or an even split.
 */
export function averageBaseline(
  observations: PairObservation[],
  itemCount: number,
): number[] {
  const winTotal = new Array<number>(itemCount).fill(0);
  const comparisonCount = new Array<number>(itemCount).fill(0);

  for (const observation of observations) {
    winTotal[observation.i] = (winTotal[observation.i] ?? 0) + observation.p;
    comparisonCount[observation.i] = (comparisonCount[observation.i] ?? 0) + 1;
    winTotal[observation.j] =
      (winTotal[observation.j] ?? 0) + (1 - observation.p);
    comparisonCount[observation.j] = (comparisonCount[observation.j] ?? 0) + 1;
  }

  return winTotal.map((total, index) => {
    const count = comparisonCount[index] ?? 0;
    return count === 0 ? 0.5 : total / count;
  });
}
