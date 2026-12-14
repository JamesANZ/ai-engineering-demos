# CLAUDE.md: standing brief for every session

Claude reads this file automatically at the start of every session. It's the agent's job description, and it stays the same across sessions.

## Project

`deadline-calc` is a small TypeScript library that works out legal notice deadlines from lease terms (for example, "30 days' written notice, excluding weekends").

## How you work in this repo (long-running mode)

1. **Start every session by reading `PLAN.md` and `PROGRESS.md`.** They are your memory. Don't rely on anything else from earlier sessions.
2. **Pick the first unchecked milestone in `PLAN.md`** and work only on that one.
3. **Write or update tests first**, then the code. Run `npm test` after every change.
4. **When the milestone's tests pass:** tick its box in `PLAN.md`, add an entry to `PROGRESS.md`, and stop. The runner script commits your work and starts a fresh session for the next milestone.
5. **If you are stuck after 3 attempts at the same problem:** write what you tried and what blocks you under "Blockers" in `PROGRESS.md`, and stop. Don't loop.

## Rules

- TypeScript with erasable types only (no enums, no parameter properties). No new dependencies. Node runs the files directly: `node --experimental-strip-types`. Tests use Node's built-in runner via `npm test`.
- Comment public functions with NatSpec: `@notice` for what it is for, `@dev` for how it works, `@param` and `@return` for inputs and outputs.
- Keep functions small and pure. Dates are ISO strings (`YYYY-MM-DD`) in and out.
- Never edit files outside `src/`, `test/`, `PLAN.md` and `PROGRESS.md`.
- Don't run git yourself. The runner script handles commits.
