# Build: Skill Card Gap Finder + Living Cards

## Why

A Skill Card is only as useful as the context in it. Creators leave gaps without noticing: missing locations, undefined terms, no owner, contradictions, stale info. And cards go out of date as their sources change. We want cards to get better over time and stay current, with the creator always in control.

It also cleans up the organisation's knowledge. When the gap finder spots old or contradictory information across Drive files, repos and the card, the creator is told where the conflict is. They can fix it at the source, which makes the card a trusted **source of truth** for the team.

## What to build

**1. Gap finder (on create and on every edit)**

- An LLM judge reviews the card against a rubric and returns questions for the creator, never verdicts on whether facts are true.
- It must reason over **everything connected to the card**: what the creator wrote, attached files, and linked connector sources (Google Drive, GitHub, and others).
- Rubric covers: every system or doc says where it lives; terms are defined; there's an owner and a fallback contact; no contradictions between the card and its sources; important details in sources that the card misses; outdated or conflicting info.
- Show the results as a short review list. The creator can answer a question (which updates the card), dismiss it, or edit the suggestion.
- **Conflict and staleness report:** when sources disagree with each other or with the card (for example, two Drive docs giving different values, or a README describing removed code), show both sides with links. The creator can pick which is correct, update the card, and flag the outdated source for its owner to fix or archive.
- The card has a simple quality status (for example, "3 open questions") that teammates can see.

**2. Living cards (source change → suggested update)**

- Watch connected sources for changes: Drive files edited or added, GitHub repos added, renamed or modified (README, docs, key config).
- When a source changes, rerun the gap finder on the affected part of the card and generate **suggested updates** (a short diff and why), each linked to the source change that caused it.
- The creator can **approve, decline or edit** each suggestion. Approving creates a new card version.
- Optional per-card setting: auto-apply low-risk updates (for example, a renamed path), always logged and reversible.

## With what

- Existing Next.js / Vercel app, existing LLM API keys.
- Vercel AI SDK: `generateText` with `Output.object` and Zod schemas for structured judge output.
- Use a **different model provider for judging** than the one that answers card questions, to avoid a model favouring its own style.
- Reuse the existing connectors, card versioning (History) and Activity. Prefer connector webhooks or change notifications, and fall back to scheduled checks.

## Guardrails

- Respect permissions: the judge only reads sources the card's creator can access, and suggestions never expose content to viewers who couldn't open the source.
- Every suggestion and auto-update is recorded in History and Activity with its source.
- Keep it simple and fit the existing stack. No new services unless necessary.

## Done when

- Creating or editing a card produces gap questions that draw on its text, attachments and connected sources.
- Changing a linked Drive file or GitHub repo produces a suggested card update that the creator can approve, decline or edit, and approving it creates a new version.
- Contradictions between sources are surfaced with both sides linked, and the creator can resolve them and flag the outdated source.
- Every change is traceable to its source and can be reverted.

## Delivery

Build it, test it (including a run where a linked Drive file or GitHub repo changes), then commit and push to `main`.
