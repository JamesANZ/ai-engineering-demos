#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Regex clause splitter
 * @notice Finds clause boundaries in legal-looking text, including text that was pasted onto too few lines.
 *
 *   node --experimental-strip-types regex-split.ts messy.txt
 *   node --experimental-strip-types regex-split.ts messy.txt --max 200
 *
 * Legal numbering is regular, so patterns can find where a clause starts:
 * headings, numbers like "2.1", labels like "Clause 7:", and sub-clauses like "(a)".
 * A clause runs until the next one starts. If it is still longer than --max, it is split
 * at its sub-clauses, and each piece keeps the clause's opening line so it still makes sense alone.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

interface SubClause {
  /** The marker, including parentheses, such as "(a)". */
  label: string;
  text: string;
}

interface ClauseChunk {
  /** "2.1", "Clause 7", or "2.1(a)" after a long clause is split. */
  label: string;
  /** Which pattern started this chunk. A split sub-clause keeps its parent's kind. */
  kind: ClauseKind;
  /** The heading in force when this clause started. */
  section: string;
  text: string;
  subs: SubClause[];
  /** True when this piece was cut out of a clause that exceeded the length cap. */
  split?: boolean;
}

/**
 * @notice The boundaries this demo understands. Each pattern is matched against one already-trimmed line.
 * @dev `heading` covers markdown headings and labels like "ARTICLE 3" or "PART IV".
 *      `numbered` covers "3.1" and "12.4.2", which need at least one dot so a bare "1." is left alone.
 *      `worded` covers "Clause 7." and "Clause 7:".
 *      `sub` covers "(a)" and "(iv)" at the start of a line. Those stay inside their parent clause.
 */
const CLAUSE_KIND = {
  numbered: "numbered",
  worded: "worded",
} as const;

type ClauseKind = (typeof CLAUSE_KIND)[keyof typeof CLAUSE_KIND];

const PATTERNS = {
  heading: /^(?:#{1,6}\s+.+|(?:ARTICLE|PART|SCHEDULE)\s+[0-9IVX]+\b.*)$/,
  numbered: /^(\d+(?:\.\d+)+)\s+/,
  worded: /^Clause\s+(\d+)[.:]\s*/i,
  sub: /^\(([a-z]|[ivx]+)\)\s+/,
} satisfies Record<string, RegExp>;

/**
 * @notice Put clause starts back onto their own lines.
 * @dev Copy-paste and some extracts glue "rent. 2.2 The rent" onto one line. The patterns below
 *      only see line starts, so this step inserts a break after . ; or : when a clause number,
 *      a "Clause N" label, or a sub-clause marker follows.
 */
function restoreLineBreaks(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/([.;:])\s+(?=\d+\.\d+\s+[A-Z])/g, "$1\n")
    .replace(/([.;:])\s+(?=Clause\s+\d+[.:])/g, "$1\n")
    .replace(/([;:](?:\s+(?:and|or))?)\s+(?=\((?:[a-z]|[ivx]+)\)\s)/g, "$1\n");
}

/**
 * @notice Walk the lines. A matching line starts a new chunk. Anything else continues the current chunk.
 * @dev Headings update the section name and are not themselves chunks. Sub-clauses are recorded on the
 *      current clause and also appended to its text, so the clause can later be split without losing them.
 */
function splitIntoClauses(text: string): ClauseChunk[] {
  const chunks: ClauseChunk[] = [];
  let section = "(none)";
  let current: ClauseChunk | null = null;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    if (PATTERNS.heading.test(line)) {
      section = line.replace(/^#+\s*/, "");
      current = null;
      continue;
    }

    const numbered = line.match(PATTERNS.numbered);
    const worded = line.match(PATTERNS.worded);
    const sub = line.match(PATTERNS.sub);

    if (numbered?.[1]) {
      current = {
        label: numbered[1],
        kind: CLAUSE_KIND.numbered,
        section,
        text: line,
        subs: [],
      };
      chunks.push(current);
      continue;
    }
    if (worded?.[1]) {
      // A "Clause N" line is its own heading. Leaving the previous article in
      // place would file notices under the repairs section.
      section = line;
      current = {
        label: `Clause ${worded[1]}`,
        kind: CLAUSE_KIND.worded,
        section,
        text: line,
        subs: [],
      };
      chunks.push(current);
      continue;
    }
    if (sub?.[1] && current) {
      current.subs.push({ label: `(${sub[1]})`, text: line });
      current.text += `\n${line}`;
      continue;
    }
    if (current) {
      current.text += ` ${line}`;
    }
  }

  return chunks;
}

/**
 * @notice Split a clause that is longer than `maxChars` into one chunk per sub-clause.
 * @dev Each piece starts with the clause's first line, then one sub-clause. A reader of that
 *      piece still sees what the list is about. Clauses with no sub-clauses are left whole,
 *      even when they are long: there is no safe boundary left to cut on.
 */
function capLength(clauses: ClauseChunk[], maxChars: number): ClauseChunk[] {
  return clauses.flatMap((clause) => {
    if (clause.text.length <= maxChars || clause.subs.length === 0)
      return [clause];
    const lead = clause.text.split("\n")[0] ?? clause.text;
    return clause.subs.map((sub) => ({
      ...clause,
      label: `${clause.label}${sub.label}`,
      text: `${lead}\n${sub.text}`,
      split: true,
    }));
  });
}

function main(): void {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      options: { max: { type: "string" } } as const,
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    console.error(
      "Usage: node --experimental-strip-types regex-split.ts [file] [--max N]",
    );
    process.exit(1);
  }
  const file = parsed.positionals[0] ?? "messy.txt";
  const maxRaw = parsed.values.max;
  const maxChars = typeof maxRaw === "string" ? Number(maxRaw) : 400;
  if (!Number.isFinite(maxChars) || maxChars < 1) {
    console.error("--max needs a positive number of characters.");
    process.exit(1);
  }

  console.log(
    `Splitting ${file} on clause numbers and "Clause N" labels. A clause longer than ${maxChars} characters is cut at its sub-clauses, and each piece keeps the opening line.`,
  );
  const restored = restoreLineBreaks(readFileSync(file, "utf8"));
  const clauses = splitIntoClauses(restored);
  const chunks = capLength(clauses, maxChars);

  for (const chunk of chunks) {
    const splitNote = chunk.split ? ", split" : "";
    console.log(
      `[${chunk.label}] (${chunk.kind}${splitNote}, ${chunk.text.length} chars) section: ${chunk.section}`,
    );
    console.log(`  ${chunk.text.replace(/\n/g, "\n  ")}\n`);
  }
  console.log(
    `${chunks.length} chunks from ${clauses.length} clauses (max ${maxChars} chars)`,
  );
}

main();
