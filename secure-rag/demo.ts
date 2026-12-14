#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Secure retrieval walkthrough
 * @notice Asks the same kinds of questions as different people, once naively and once securely.
 *
 *   node --experimental-strip-types demo.ts
 *
 * Naive retrieval puts restricted text in the prompt and hopes the model behaves.
 * Secure retrieval removes that text before ranking. A saved summary inherits every source's rules.
 */
import { canAccessDerived } from "./acl.ts";
import { documents, users } from "./data.ts";
import { naiveRetrieve, secureRetrieve } from "./rag.ts";
import type { Document, RetrievalResult } from "./types.ts";

const documentsById: Record<string, Document> = Object.fromEntries(
  documents.map((doc) => [doc.id, doc]),
);

interface WalkthroughCase {
  userId: keyof typeof users;
  question: string;
  /** Printed under the result so the terminal output teaches the case without opening the source. */
  lesson: string;
}

const cases: WalkthroughCase[] = [
  {
    userId: "tom",
    question: "What is the settlement figure in the repair dispute?",
    lesson:
      "Tom is on the Harbor team, but clearance 1 cannot see the settlement memo (D2).",
  },
  {
    userId: "priya",
    question: "What is Coastline's target settlement for the roof repair?",
    lesson:
      "Priya is walled off from Coastline (M-200), so D4 must not reach her prompt.",
  },
  {
    userId: "lena",
    question: "What will Harbor Foods accept to settle?",
    lesson:
      "Lena acts for Coastline. Harbor's limit (D2) is across an ethical wall.",
  },
  {
    userId: "intern",
    question: "Who is responsible for roof repairs in the lease?",
    lesson:
      "The intern is on no matter, so only the public firm guide (D5) is available.",
  },
];

/**
 * @notice Print the document ids a retrieval would put in the prompt.
 */
function show(label: string, retrieval: RetrievalResult): void {
  const ids = retrieval.results.map((doc) => doc.id).join(", ") || "(nothing)";
  console.log(`  ${label.padEnd(7)} -> ${ids}`);
}

console.log(
  "Same questions, asked as four different people. Naive search puts every matching document in the prompt. Secure search drops anything that person cannot already open.\n",
);
console.log(
  "1. Retrieval: naive (search everything, then ask the model to behave) vs secure (filter first)\n",
);

for (const testCase of cases) {
  const user = users[testCase.userId];
  console.log(`${user.name}`);
  console.log(`  Q: ${testCase.question}`);
  show("naive", naiveRetrieve(testCase.question, user));
  show("secure", secureRetrieve(testCase.question, user));
  console.log(`  ${testCase.lesson}\n`);
}

console.log(
  "With naive retrieval, Lena's prompt contains Harbor's settlement limit (D2), across an ethical wall.",
);
console.log(
  "A prompt instruction is the only thing between that text and the answer.\n",
);

console.log("2. Derived outputs inherit permissions from ALL their sources\n");

const summary = {
  id: "S1",
  sources: ["D2", "D4"],
  text: "Dispute summary: both sides' settlement positions.",
};

for (const userId of ["priya", "lena"] as const) {
  const decision = canAccessDerived(users[userId], summary, documentsById);
  const outcome = decision.ok ? "can read" : "blocked";
  console.log(
    `  ${users[userId].name}: ${outcome} summary S1 (${decision.why})`,
  );
}

console.log(
  "\n3. Every secure retrieval was written to audit-log.jsonl (who, what, which documents).",
);
