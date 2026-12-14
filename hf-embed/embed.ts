/**
 * @title Local embeddings
 * @notice Turns lease clauses and questions into vectors with a small Hugging Face model, then finds the closest clause.
 *
 *   npm install
 *   node --experimental-strip-types embed.ts
 *   node --experimental-strip-types embed.ts "Can I paint the walls?"
 *
 * No API key. The first run downloads all-MiniLM-L6-v2 (about 23 MB) and caches it.
 * After that the demo works offline.
 *
 * An embedding is a list of numbers: coordinates in a meaning space. Texts about the same
 * thing land near each other even when they share no words, which is why "behind on payments"
 * can match a clause about interest on late rent.
 *
 * The model was trained by contrastive learning: matching pairs (a question and its answer)
 * are pulled together, and unrelated texts are pushed apart. all-MiniLM-L6-v2 is small and
 * general-purpose. A legal product would test larger or domain-tuned models on its own questions.
 */
import "../load-env.ts";
import { pipeline } from "@huggingface/transformers";

/** One vector: 384 numbers for this model, after pooling. */
type Vector = number[];

interface RankedClause {
  text: string;
  /** Cosine similarity. Closer to 1 means more similar. Closer to 0 means unrelated. */
  score: number;
}

const MODEL_ID = "Xenova/all-MiniLM-L6-v2";

const clauses = [
  "The Landlord is responsible for structural repairs to the building, including the roof and external walls.",
  "The Tenant must keep the Premises in good repair, except for fair wear and tear.",
  "The Tenant must pay the Rent monthly in advance on the first day of each month.",
  "If the Tenant pays late, interest accrues on the overdue amount at 8% per year.",
  "Any notice must be in writing and delivered by hand, by post, or by email.",
];

/**
 * @notice The questions to rank. One argument replaces the built-in three.
 */
function questionsFromArgv(argv: string[]): string[] {
  const ownQuestion = argv[2];
  if (ownQuestion) return [ownQuestion];
  return [
    "Who fixes the roof?",
    "What happens if I'm behind on payments?",
    // Shares no content words with the notice clause, and still ranks it first.
    "Where do I send a formal message?",
  ];
}

/**
 * @notice The tensor shape this demo needs from the embedding pipeline.
 * @dev The library returns a tensor. Mean pooling has already collapsed the tokens into one row per text.
 */
interface PooledTensor {
  tolist(): number[][];
}

/**
 * @notice Turn each text into one normalised vector.
 * @dev Mean pooling averages the token vectors into a single vector for the whole text.
 *      Normalising makes every vector length 1, so cosine similarity is a dot product.
 */
async function toVectors(
  embed: (
    texts: string[],
    options: { pooling: "mean"; normalize: true },
  ) => Promise<PooledTensor>,
  texts: string[],
): Promise<Vector[]> {
  const output = await embed(texts, { pooling: "mean", normalize: true });
  return output.tolist();
}

/**
 * @notice Cosine similarity of two normalised vectors. Equivalent to their dot product.
 */
function similarity(left: Vector, right: Vector): number {
  let total = 0;
  for (let index = 0; index < left.length; index++) {
    total += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return total;
}

/**
 * @notice Rank every clause against one question vector. Highest similarity first.
 */
function rankClauses(
  questionVector: Vector,
  clauseVectors: Vector[],
): RankedClause[] {
  return clauses
    .map((text, index) => ({
      text,
      score: similarity(questionVector, clauseVectors[index] ?? []),
    }))
    .sort((left, right) => right.score - left.score);
}

async function main(): Promise<void> {
  console.log(
    `Embedding lease clauses with ${MODEL_ID}, then ranking them against each question. The first run downloads the model; later runs use the cache.`,
  );
  const embedder = await pipeline("feature-extraction", MODEL_ID);
  const questions = questionsFromArgv(process.argv);

  const clauseVectors = await toVectors(embedder, clauses);
  const questionVectors = await toVectors(embedder, questions);
  const width = clauseVectors[0]?.length ?? 0;
  const sample = (clauseVectors[0] ?? [])
    .slice(0, 4)
    .map((value) => value.toFixed(3))
    .join(", ");
  console.log(`Each text became ${width} numbers, e.g. [${sample}, ...]\n`);

  questions.forEach((question, index) => {
    const ranked = rankClauses(questionVectors[index] ?? [], clauseVectors);
    console.log(`Q: ${question}`);
    for (const hit of ranked.slice(0, 2)) {
      console.log(`   ${hit.score.toFixed(2)}  ${hit.text}`);
    }
    console.log();
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
});
