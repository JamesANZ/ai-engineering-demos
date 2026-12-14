#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Three ways to chunk a markdown contract
 * @notice Cuts one document three ways, so you can see what each way does to a clause.
 *
 *   node --experimental-strip-types chunk.ts contract.md
 *   node --experimental-strip-types chunk.ts contract.md --query "who pays for repairs to the roof"
 *
 * 1. Fixed size. Cut every N characters. Simple, and blind to sentences.
 * 2. By clause. One chunk per numbered paragraph, so a clause is never cut in half.
 * 3. Parent-child. Search the small clause, but hand the model the whole section it came from.
 *    That is "small to big": precise search, enough context to answer.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";

interface FixedChunk {
  text: string;
}

interface Clause {
  /** The clause number as printed, such as "3.1". */
  number: string;
  /** The clause plus any following lines that belong to it, until the next clause or heading. */
  text: string;
}

interface Section {
  heading: string;
  /** The raw markdown of the section, including the heading. This is what the model would receive. */
  body: string;
  clauses: Clause[];
}

interface ParentChunk {
  id: string;
  heading: string;
  text: string;
}

interface ChildChunk {
  id: string;
  parentId: string;
  /** Where this clause came from. Useful in an answer even when the parent text is not sent. */
  meta: { doc: string; section: string; clause: string };
  text: string;
}

/**
 * @notice Cut the text into windows of `size` characters, each overlapping the previous by `overlap`.
 * @dev Overlap keeps a sentence that sits on a boundary from being lost entirely. It does not
 *      keep the sentence intact: chunks still start and end mid-word. Size must be larger than overlap.
 * @return One chunk per window, in document order.
 */
function fixedSize(text: string, size = 300, overlap = 50): FixedChunk[] {
  if (size <= overlap) {
    throw new Error(
      "Chunk size must be larger than the overlap, or the window never moves forward.",
    );
  }
  const chunks: FixedChunk[] = [];
  for (let start = 0; start < text.length; start += size - overlap) {
    chunks.push({ text: text.slice(start, start + size) });
  }
  return chunks;
}

/**
 * @notice Split markdown into sections (headings) and the numbered clauses inside each section.
 * @dev A heading is a line starting with 1 to 3 hash marks. A clause is a line starting with a
 *      number like "3.1". Lines after a clause, until the next clause or heading, are part of that clause.
 *      Text before the first heading is ignored, because it has no section to belong to.
 */
function parseSections(text: string): Section[] {
  const sections: Section[] = [];
  let current: Section | null = null;

  for (const line of text.split("\n")) {
    const heading = line.match(/^#{1,3}\s+(.*)/);
    if (heading?.[1]) {
      current = { heading: heading[1].trim(), clauses: [], body: `${line}\n` };
      sections.push(current);
      continue;
    }
    if (!current) continue;

    current.body += `${line}\n`;
    const clause = line.match(/^\s*(\d+(?:\.\d+)+)\s+(.*)/);
    if (clause?.[1]) {
      current.clauses.push({ number: clause[1], text: line.trim() });
    } else if (line.trim() && current.clauses.length > 0) {
      const last = current.clauses[current.clauses.length - 1];
      if (last) last.text += ` ${line.trim()}`;
    }
  }

  return sections;
}

/**
 * @notice One chunk per clause, with no surrounding section. Clean units, missing context.
 */
function byClause(sections: Section[]): FixedChunk[] {
  return sections.flatMap((section) =>
    section.clauses.map((clause) => ({ text: clause.text })),
  );
}

/**
 * @notice Build small searchable children and the larger parent section each child belongs to.
 * @param docName File name stored on each child, so a hit can say which document it came from.
 */
function parentChild(
  sections: Section[],
  docName: string,
): { parents: ParentChunk[]; children: ChildChunk[] } {
  const parents = sections.map((section, index) => ({
    id: `sec-${index}`,
    heading: section.heading,
    text: section.body.trim(),
  }));
  const children = sections.flatMap((section, index) =>
    section.clauses.map((clause) => ({
      id: `cl-${clause.number}`,
      parentId: `sec-${index}`,
      meta: { doc: docName, section: section.heading, clause: clause.number },
      text: clause.text,
    })),
  );
  return { parents, children };
}

/**
 * @notice Shorten a chunk for the terminal. Whitespace is collapsed so a preview stays on one line.
 */
function preview(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ");
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

/**
 * @notice Word-overlap search over child clauses, then print each matching child's parent section once.
 * @dev Several clauses in one section often match the same question. The parent is sent once,
 *      not once per child. Filler words are dropped so "who" and "the" do not count as matches.
 */
function searchParents(
  query: string,
  parents: ParentChunk[],
  children: ChildChunk[],
): void {
  const stopWords = new Set(
    "the a an of to and or for in on is are be by who what which".split(" "),
  );
  const words = (text: string): string[] =>
    (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
      (word) => !stopWords.has(word),
    );

  const queryWords = new Set(words(query));
  const ranked = children
    .map((child) => ({
      child,
      score: new Set(words(child.text).filter((word) => queryWords.has(word)))
        .size,
    }))
    .filter((hit) => hit.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3);

  if (ranked.length === 0) {
    console.log("No matching clause.");
    return;
  }

  for (const hit of ranked) {
    console.log(
      `MATCHED CHILD ${hit.child.id} (score ${hit.score}) ${JSON.stringify(hit.child.meta)}`,
    );
    console.log(`  "${hit.child.text}"`);
  }

  const parentIds = new Set(ranked.map((hit) => hit.child.parentId));
  for (const parentId of parentIds) {
    const parent = parents.find((item) => item.id === parentId);
    if (!parent) continue;
    console.log(
      `\nCONTEXT SENT TO LLM (parent section "${parent.heading}"):\n${parent.text}`,
    );
  }
}

function showStrategies(
  text: string,
  sections: Section[],
  docName: string,
): void {
  const fixed = fixedSize(text);
  console.log(
    `\n=== 1. FIXED-SIZE (300 chars, 50 overlap): ${fixed.length} chunks ===`,
  );
  fixed
    .slice(0, 4)
    .forEach((chunk, index) =>
      console.log(`[${index}] "${preview(chunk.text)}"`),
    );
  console.log(
    "   Notice chunks start and end mid-sentence, splitting clauses apart.",
  );

  const clauses = byClause(sections);
  console.log(`\n=== 2. BY CLAUSE: ${clauses.length} chunks ===`);
  clauses
    .slice(0, 4)
    .forEach((chunk, index) =>
      console.log(`[${index}] "${preview(chunk.text)}"`),
    );
  console.log(
    "   Each chunk is one whole clause, but on its own it doesn't say which section or document it came from.",
  );

  const { parents, children } = parentChild(sections, docName);
  console.log(
    `\n=== 3. PARENT-CHILD: ${children.length} child chunks, ${parents.length} parent sections ===`,
  );
  children.slice(0, 4).forEach((child) => {
    console.log(
      `${child.id} -> ${child.parentId} ${JSON.stringify(child.meta)}`,
    );
    console.log(`   "${preview(child.text, 70)}"`);
  });
  console.log(
    "   You search the small children; the model gets the matching child's whole parent section.",
  );
}

function main(): void {
  const usage =
    'Usage: node --experimental-strip-types chunk.ts <file.md> [--query "text"]';
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      options: { query: { type: "string" } } as const,
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    console.error(usage);
    process.exit(1);
  }
  const file = parsed.positionals[0];
  if (!file) {
    console.error(usage);
    process.exit(1);
  }
  const query =
    typeof parsed.values.query === "string" ? parsed.values.query : undefined;

  const text = readFileSync(file, "utf8");
  const sections = parseSections(text);
  const docName = basename(file);

  if (!query) {
    console.log(
      `Cutting ${docName} three ways, so you can see what each cut does to a clause.`,
    );
    showStrategies(text, sections, docName);
    return;
  }

  console.log(`Searching the small clauses in ${docName} for: ${query}`);
  console.log(
    "A hit is one clause. The section printed after it is what a model would receive.",
  );
  const { parents, children } = parentChild(sections, docName);
  searchParents(query, parents, children);
}

main();
