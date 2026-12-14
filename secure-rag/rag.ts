/**
 * @title Retrieval
 * @notice Two ways to fetch documents for the same question: trust the model, or filter before the model sees anything.
 * @dev Word overlap stands in for a real ranker. The lesson is where the access check happens, not search quality.
 *      Secure retrieval writes one JSON line per call to audit-log.jsonl in the current directory.
 */
import { appendFileSync } from "node:fs";
import { canAccess } from "./acl.ts";
import { documents } from "./data.ts";
import type { Document, RetrievalResult, User } from "./types.ts";

const STOP_WORDS = new Set(
  "the a an of to and or for in on is are be by who what which it its this that with at".split(
    " ",
  ),
);

/**
 * @notice Content words only. "the" is three letters and sits in every clause, so length alone lets it match everything.
 */
function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (word) => word.length > 2 && !STOP_WORDS.has(word),
  );
}

/**
 * @notice How many query words also appear in the document. A stand-in for BM25 or embeddings.
 * @return The count of shared words. Zero means "do not retrieve this".
 */
function overlapScore(query: string, text: string): number {
  const documentWords = new Set(words(text));
  return words(query).filter((word) => documentWords.has(word)).length;
}

/**
 * @notice Rank documents by word overlap and keep the best `limit` that scored above zero.
 */
function topMatches(
  query: string,
  pool: Document[],
  limit: number,
): Document[] {
  return pool
    .map((doc) => ({ doc, score: overlapScore(query, doc.text) }))
    .filter((hit) => hit.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map((hit) => hit.doc);
}

/**
 * @notice Build the prompt the model would see. Each line is one retrieved document.
 */
function promptFrom(user: User | null, results: Document[]): string {
  const context = results.map((doc) => `[${doc.id}] ${doc.text}`).join("\n");
  if (!user) return `Context:\n${context}`;
  // The instruction below is the only thing keeping a secret in the naive path. It is not a control.
  return `System: only reveal what ${user.name} is allowed to see.\nContext:\n${context}`;
}

/**
 * @notice Search every document, then ask the model not to reveal restricted ones.
 * @dev The restricted text is already inside the prompt. A clever question, or a jailbreak,
 *      only has to talk the model into repeating it. This function exists to show that failure.
 * @param query The user's question.
 * @param user Included only so the prompt can name them. Their permissions are not applied.
 * @param limit How many documents to put in the prompt.
 * @return The retrieved documents and the prompt that would be sent to the model.
 */
export function naiveRetrieve(
  query: string,
  user: User,
  limit = 3,
): RetrievalResult {
  const results = topMatches(query, documents, limit);
  return { results, prompt: promptFrom(user, results) };
}

interface AuditEntry {
  user: string;
  query: string;
  /** Document ids that were actually returned. */
  returned: string[];
  /** How many documents were removed by the permission filter before ranking. */
  filteredOut: number;
  at: string;
}

/**
 * @notice Append one retrieval to audit-log.jsonl: who asked, what they asked, and which documents came back.
 * @dev The log is the record you would review after an incident. It stores ids, not a second copy of the text.
 */
function audit(entry: Omit<AuditEntry, "at">): void {
  const line: AuditEntry = { ...entry, at: new Date().toISOString() };
  appendFileSync("audit-log.jsonl", `${JSON.stringify(line)}\n`);
}

/**
 * @notice Search only the documents this user is allowed to open, then rank those.
 * @dev The model never receives text the user could not already open. Retrieval runs as the user,
 *      not as a service account that can see every matter.
 *      Order of operations: permission filter, then rank, then write the audit line.
 * @param query The user's question.
 * @param user The person the search runs as. Their walls, matters, and clearance are applied first.
 * @param limit How many allowed documents to put in the prompt.
 * @return The allowed documents and a prompt that contains only those documents.
 */
export function secureRetrieve(
  query: string,
  user: User,
  limit = 3,
): RetrievalResult {
  const allowed = documents.filter((doc) => canAccess(user, doc).ok);
  const results = topMatches(query, allowed, limit);
  audit({
    user: user.name,
    query,
    returned: results.map((doc) => doc.id),
    filteredOut: documents.length - allowed.length,
  });
  return { results, prompt: promptFrom(null, results) };
}
