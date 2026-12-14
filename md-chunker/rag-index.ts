#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Tiny index: embed, store, and search
 * @notice Chunks a contract, stores two indexes, and searches them three ways.
 *
 *   node --experimental-strip-types rag-index.ts build contract.md
 *   node --experimental-strip-types rag-index.ts search "who fixes the roof"
 *
 * Embeddings turn text into a fixed list of numbers. Similar texts point a similar way.
 * The default embedder is a toy: it hashes spellings, so "repair" and "repairs" land near
 * each other, but it does not know that "roof" and "structure" are related.
 * An OPENAI_API_KEY in the repo root .env uses text-embedding-3-small instead. Rebuild after switching,
 * because vectors from different models cannot be compared.
 *
 * The file index.json holds both indexes:
 *   - dense: one vector per clause
 *   - keyword: a word pointing at the clause ids that contain it (an inverted index)
 */
import "../load-env.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

/** How many slots the toy embedder uses. Real models choose their own length. */
const TOY_DIMENSIONS = 256;
const TOY_MODEL = "toy-hash-256";
const OPENAI_MODEL = "text-embedding-3-small";

interface Chunk {
  /** Clause number, used as the id in both indexes. */
  id: string;
  meta: { doc: string; section: string };
  text: string;
}

const EMBEDDING_MODELS = [TOY_MODEL, OPENAI_MODEL] as const;

const SearchIndexSchema = z.object({
  model: z.enum(EMBEDDING_MODELS),
  chunks: z.array(
    z.object({
      id: z.string(),
      meta: z.object({ doc: z.string(), section: z.string() }),
      text: z.string(),
      vector: z.array(z.number()),
    }),
  ),
  inverted: z.record(z.string(), z.array(z.string())),
});

type SearchIndex = z.infer<typeof SearchIndexSchema>;

const INDEX_COMMAND = {
  build: "build",
  search: "search",
} as const;

interface RankedHit {
  id: string;
  score: number;
}

const STOP_WORDS = new Set(
  "the a an of to and or for in on is are be by who what which it its this that with at".split(
    " ",
  ),
);

/**
 * @notice Scale a vector to length 1, so later comparison is just a dot product.
 * @dev A zero vector (empty text) is left as zeros. Dividing by zero would produce NaN.
 */
function normalise(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  if (length === 0) return vector;
  return vector.map((value) => value / length);
}

/**
 * @notice Cosine similarity of two length-1 vectors. 1 means the same direction, 0 means unrelated.
 */
function cosine(left: number[], right: number[]): number {
  let total = 0;
  for (let index = 0; index < left.length; index++) {
    total += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return total;
}

/**
 * @notice Content words only. The keyword index ignores filler, so "the" does not match every clause.
 */
function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (word) => !STOP_WORDS.has(word),
  );
}

/**
 * @notice FNV-1a hash into a slot in the toy vector. Same spelling always hits the same slot.
 */
function hashSlot(text: string): number {
  let hash = 2166136261;
  for (const character of text) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return (hash >>> 0) % TOY_DIMENSIONS;
}

/**
 * @notice Toy embedding: hash each word, and each 3-letter piece of it, into a shared vector.
 * @dev "repair" and "repairs" share letter pieces, so their vectors overlap. Meaning is not modelled.
 *      The vector is mostly zeros. That is normal for feature hashing into 256 slots.
 */
function toyEmbed(text: string): number[] {
  const vector = new Array<number>(TOY_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const wholeWord = hashSlot(word);
    vector[wholeWord] = (vector[wholeWord] ?? 0) + 1;
    const padded = `#${word}#`;
    for (let index = 0; index < padded.length - 2; index++) {
      const slot = hashSlot(padded.slice(index, index + 3));
      vector[slot] = (vector[slot] ?? 0) + 0.5;
    }
  }
  return normalise(vector);
}

interface OpenAiEmbeddingReply {
  data?: Array<{ embedding?: number[] }>;
}

/**
 * @notice Embed a batch with OpenAI text-embedding-3-small.
 * @dev Vectors are normalised here so cosine similarity matches the toy embedder's convention.
 */
async function openAiEmbed(texts: string[]): Promise<number[][]> {
  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ""}`,
    },
    body: JSON.stringify({ model: OPENAI_MODEL, input: texts }),
  });
  if (!response.ok) {
    throw new Error(
      `Embedding API ${response.status}: ${await response.text()}`,
    );
  }
  const reply = (await response.json()) as OpenAiEmbeddingReply;
  return (reply.data ?? []).map((item) => normalise(item.embedding ?? []));
}

/**
 * @notice Embed with the real model when a key is set, otherwise with the toy hasher.
 */
async function embedMany(texts: string[]): Promise<number[][]> {
  if (process.env.OPENAI_API_KEY) return openAiEmbed(texts);
  return texts.map(toyEmbed);
}

function currentModelName(): (typeof EMBEDDING_MODELS)[number] {
  return process.env.OPENAI_API_KEY ? OPENAI_MODEL : TOY_MODEL;
}

/**
 * @notice One chunk per numbered clause, tagged with the heading above it.
 * @dev Continuation lines are not joined. This index is deliberately simpler than chunk.ts:
 *      it shows indexing, and assumes each clause already occupies one line.
 */
function chunkDocument(text: string, docName: string): Chunk[] {
  const chunks: Chunk[] = [];
  let section = "";
  for (const line of text.split("\n")) {
    const heading = line.match(/^#{1,6}\s+(.*)/);
    if (heading?.[1]) {
      section = heading[1];
      continue;
    }
    const clause = line.match(/^\s*(\d+(?:\.\d+)+)\s+(.*)/);
    if (clause?.[1]) {
      chunks.push({
        id: clause[1],
        meta: { doc: docName, section },
        text: line.trim(),
      });
    }
  }
  return chunks;
}

/**
 * @notice Build index.json: a vector per clause, and a map from word to clause ids.
 */
async function build(file: string | undefined): Promise<void> {
  if (!file) {
    console.error(
      "Usage: node --experimental-strip-types rag-index.ts build <file.md>",
    );
    process.exit(1);
  }
  console.log(
    `Building two indexes from ${file}: one vector per clause, and a word-to-clause table.`,
  );
  const chunks = chunkDocument(readFileSync(file, "utf8"), file);
  if (chunks.length === 0) {
    throw new Error(`No numbered clauses found in ${file}.`);
  }
  const vectors = await embedMany(chunks.map((chunk) => chunk.text));
  const inverted: Record<string, string[]> = {};
  for (const chunk of chunks) {
    for (const token of new Set(tokens(chunk.text))) {
      const postings = inverted[token] ?? [];
      postings.push(chunk.id);
      inverted[token] = postings;
    }
  }

  const index: SearchIndex = {
    model: currentModelName(),
    chunks: chunks.map((chunk, index) => ({
      ...chunk,
      vector: vectors[index] ?? [],
    })),
    inverted,
  };
  writeFileSync("index.json", JSON.stringify(index));

  const first = chunks[0];
  const firstVector = vectors[0] ?? [];
  console.log(
    `Indexed ${chunks.length} chunks with ${index.model} (${firstVector.length} numbers each) -> index.json`,
  );
  const nonzero = firstVector
    .map((value, slot) => [slot, value] as const)
    .filter(([, value]) => value !== 0)
    .slice(0, 5);
  console.log(
    `Example: clause ${first?.id} -> mostly zeros, nonzero slots like ${nonzero
      .map(([slot, value]) => `[${slot}]=${value.toFixed(3)}`)
      .join(" ")} ...`,
  );
  const repairIds = inverted.repair ?? [];
  console.log(
    `Keyword index has ${Object.keys(inverted).length} distinct words, e.g. "repair" -> [${repairIds.join(", ")}]`,
  );
}

/**
 * @notice Keyword score: sum, over the query's words, of how rare each word is in the index.
 * @dev A word in every clause is nearly useless, so it adds almost nothing.
 *      A word in one clause adds more. This is a small version of the IDF part of BM25.
 */
function keywordRank(query: string, index: SearchIndex): RankedHit[] {
  const scores: Record<string, number> = {};
  const clauseCount = index.chunks.length;
  for (const token of new Set(tokens(query))) {
    const postings = index.inverted[token] ?? [];
    if (postings.length === 0) continue;
    const weight = Math.log(1 + clauseCount / postings.length);
    for (const id of postings) {
      scores[id] = (scores[id] ?? 0) + weight;
    }
  }
  return Object.entries(scores)
    .map(([id, score]) => ({ id, score }))
    .sort((left, right) => right.score - left.score);
}

/**
 * @notice Merge two rankings by position, not by score.
 * @dev Dense scores and keyword scores live on different scales, so adding them is meaningless.
 *      Reciprocal rank fusion (the constant 60 is the usual one) gives rank 1 a contribution of 1/61,
 *      rank 2 a contribution of 1/62, and adds those contributions when an id appears in both lists.
 */
function fuseByRank(rankings: RankedHit[][]): RankedHit[] {
  const fused: Record<string, number> = {};
  for (const ranking of rankings) {
    ranking.forEach((hit, rank) => {
      fused[hit.id] = (fused[hit.id] ?? 0) + 1 / (60 + rank + 1);
    });
  }
  return Object.entries(fused)
    .map(([id, score]) => ({ id, score }))
    .sort((left, right) => right.score - left.score);
}

/**
 * @notice Compare the query with every stored vector. Fine for a dozen clauses. Millions need an index such as HNSW.
 */
function denseRank(queryVector: number[], index: SearchIndex): RankedHit[] {
  return index.chunks
    .map((chunk) => ({
      id: chunk.id,
      score: cosine(queryVector, chunk.vector),
    }))
    .sort((left, right) => right.score - left.score);
}

function show(
  title: string,
  hits: RankedHit[],
  byId: Record<string, SearchIndex["chunks"][number]>,
): void {
  console.log(`\n${title}`);
  if (hits.length === 0) {
    console.log("  (no hits)");
    return;
  }
  for (const hit of hits.slice(0, 3)) {
    const text = byId[hit.id]?.text.slice(0, 85) ?? "(missing chunk)";
    console.log(`  ${hit.score.toFixed(3)}  [${hit.id}] ${text}`);
  }
}

async function search(query: string | undefined): Promise<void> {
  if (!query) {
    console.error(
      'Usage: node --experimental-strip-types rag-index.ts search "<query>"',
    );
    process.exit(1);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync("index.json", "utf8"));
  } catch {
    throw new Error(
      "index.json is missing or not valid JSON. Build the index first.",
    );
  }
  const checked = SearchIndexSchema.safeParse(parsed);
  if (!checked.success) {
    throw new Error(
      "index.json does not match the index this demo writes. Rebuild it.",
    );
  }
  const index = checked.data;
  if (index.model !== currentModelName()) {
    throw new Error(
      `index.json was built with ${index.model}; rebuild with the same embedder.`,
    );
  }
  const [queryVector] = await embedMany([query]);
  if (!queryVector)
    throw new Error("The embedder returned no vector for the query.");

  const dense = denseRank(queryVector, index);
  const keyword = keywordRank(query, index);
  const hybrid = fuseByRank([dense, keyword]);
  const byId = Object.fromEntries(
    index.chunks.map((chunk) => [chunk.id, chunk]),
  );

  console.log(
    `Searching for "${query}" with ${index.model}. Dense search compares vectors. Keyword search uses the word index. Hybrid search merges those two lists by rank.`,
  );
  show("DENSE (vector similarity):", dense, byId);
  show("KEYWORD (inverted index):", keyword, byId);
  show("HYBRID (rank fusion of both):", hybrid, byId);
}

const [command, argument] = process.argv.slice(2);
if (command === INDEX_COMMAND.build) {
  await build(argument);
} else if (command === INDEX_COMMAND.search) {
  await search(argument);
} else {
  console.log(
    'Usage: node --experimental-strip-types rag-index.ts build <file.md> | search "<query>"',
  );
}
