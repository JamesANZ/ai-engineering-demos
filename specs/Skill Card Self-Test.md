# Feature spec: Skill Card Self-Test (auto Q&A review)

## Goal

When a creator finishes drafting a Skill Card, the app generates likely questions, answers them using the card's normal grounded Q&A, and asks the creator to review each answer. Approved Q&A becomes a saved test set that is rerun whenever the card changes. This catches wrong answers before teammates see them and steadily improves the card.

## Context

- Existing concepts to reuse: Skill Card, Ask with Card / Grounded Q&A (answers cite sources and owner), card History (versions), Sharing/Visibility, Activity.
- Grounded Q&A already declines when the card doesn't cover something (for example, "Which banks are part of the testnet pilot?" gets "I do not know... please ping the owner"). That decline behaviour must be tested too, not just correct answers.
- Fit the implementation to the existing stack, data layer and UI components. Don't add new dependencies unless necessary.

## User flow

1. Creator saves a new card, or a new version of one.
2. A **Self-Test** step appears: "We'll test this card with questions teammates might ask." It starts automatically, and the creator can skip it.
3. The app generates about 10 to 15 questions (configurable):
   - **Answerable** (about 70%): questions the card plus its attached docs should answer.
   - **Trap** (about 30%): plausible questions the card should _not_ answer, such as details deliberately left out, adjacent topics, or made-up specifics. The expected behaviour is a clear decline that points to the owner.
4. Each question is answered through the **same Grounded Q&A pipeline** teammates use, with sources shown. Don't use a special path, or the test means nothing.
5. The creator reviews a list of Q&A pairs. Each row offers:
   - ✅ **Correct**
   - ⚠️ **Flag**: pick a reason (wrong, incomplete, outdated, should have declined, shouldn't have declined) and optionally write the correct answer
   - ✏️ **Edit question** / 🗑 **Remove** (if the question isn't useful)
6. **Flag → fix:** after flagging, prompt "Add the missing or corrected info to the card?" with a quick-add box that appends to the card and creates a new version. Then rerun that question and show the new answer.
7. Approved pairs (✅, plus flagged ones with a corrected answer) are saved as the card's **test set**.

## Regression on edit

- Whenever a new card version is saved, rerun the test set in the background.
- For each question, compare the new answer with the approved answer using an LLM judge: "same meaning / changed / now declines / now answers a trap".
- If anything changed, show a badge on the card ("2 answers changed since v3") and list them for review in the same review UI.
- Log the result in History/Activity: version, pass count, changed count.

## Data model (suggested; adapt to the existing schema)

```
SelfTestQuestion {
  id, cardId, question, kind: "answerable" | "trap",
  source: "generated" | "creator_added",
  approvedAnswer?: string,          // the creator-confirmed answer, or for traps: "should decline"
  status: "pending" | "approved" | "flagged" | "removed",
  flagReason?: "wrong" | "incomplete" | "outdated" | "should_decline" | "should_not_decline",
  createdAt, updatedAt
}
SelfTestRun {
  id, cardId, cardVersion, startedAt,
  results: [{ questionId, answer, sources[], verdict: "match" | "changed" | "declined" | "answered_trap" }]
}
```

## LLM prompts (outline)

- **Question generator:** input is the card text plus attached doc titles and excerpts. Output is JSON `{ answerable: [..], trap: [..] }`. Instructions: write questions in a teammate's plain voice, avoid duplicates, make traps plausible and not silly, and never include the answer in the question.
- **Regression judge:** input is the question, the approved answer and the new answer. Output is JSON `{ verdict, reason }`. Score meaning, not wording.

## Acceptance criteria

- [ ] Saving a card offers Self-Test, and it can be skipped.
- [ ] At least 10 questions are generated, with at least 3 traps, each labelled answerable or trap.
- [ ] Answers come from the existing Grounded Q&A pipeline and show their sources.
- [ ] The creator can approve, flag (with a reason), edit or remove each question.
- [ ] Flagging offers a quick-add to the card. Saving it creates a new version and reruns that question.
- [ ] Saving any new card version reruns the approved test set and shows a "changed answers" badge when the judge reports differences.
- [ ] Each run is recorded with card version, pass count and changed count, and is visible in History or Activity.
- [ ] A trap question answered with specifics (instead of a decline) is shown as a failure.

## Out of scope (for now)

- Teammates flagging answers in normal Ask chats. That is a good follow-up, feeding into the same test set.
- Cross-card test sets.
- Scoring dashboards beyond the per-card badge and run log.

## Why this matters

It turns each card into a small, maintained eval set. Experts confirm what "correct" looks like, the card improves through flags, and every edit is regression-tested.
