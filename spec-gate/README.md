# spec-gate

A learning demo of how to stop bad specs from reaching an agent in **agent-first process execution**. A person writes a task spec. The gate checks it before any agent runs. The results of each run then feed back to improve the gate. The shape check is zod. The vague-wording rules and the feedback log live in `gate.ts`. NatSpec above each layer says what that check is allowed to decide. Node 22.17+. Run `npm install` from the repo root first.

## What it does, in plain English

Think of it as a bouncer with three jobs:

1. **Schema check: "Is the form filled in?"**
   Every spec must have a goal, context, inputs, constraints, out-of-scope items, and at least two acceptance criteria. If anything is missing, the spec is rejected outright.
2. **Reviewer check: "Is it filled in _well_?"**
   A form can be complete and still useless ("summary is good"). The reviewer reads the spec and sends it back with questions when wording is vague, criteria can't be checked, or inputs don't say where they live. Offline it uses simple word rules. An `ANTHROPIC_API_KEY` in the repo root `.env` asks Claude to do that review against a rubric, which is LLM-as-a-judge pointed at the _input_ instead of the output. `npm run spec-gate` skips `.env`, so the word rules still run.
3. **Feedback loop: "Did good specs actually lead to good runs?"**
   After an agent runs, you record `success` or `rework`. `stats` shows the most common spec problems (what to train people on) and which approved specs still needed rework (a sign the rubric is missing something).

## Spec

|                  |                                                                         |
| ---------------- | ----------------------------------------------------------------------- |
| **Input**        | A JSON spec file (see `specs/`)                                         |
| **Output**       | Approved / sent back with questions / rejected, printed to the terminal |
| **State**        | Every check and outcome is appended to `feedback-log.jsonl`             |
| **Dependencies** | zod, installed with `npm install` at the repo root. Node 22.17+         |

Required spec fields:

| Field                | Why it matters                                               |
| -------------------- | ------------------------------------------------------------ |
| `goal`               | What "done" achieves and who it's for                        |
| `context`            | What the agent can't guess                                   |
| `inputs`             | Where the material lives (path, link, system)                |
| `constraints`        | Rules the agent must follow                                  |
| `outOfScope`         | Stops the agent from wandering                               |
| `acceptanceCriteria` | Concrete checks for "done". This is the most important field |

## Try it

```bash
node --experimental-strip-types gate.ts check specs/incomplete.json
node --experimental-strip-types gate.ts check specs/vague.json
node --experimental-strip-types gate.ts check specs/good.json
node --experimental-strip-types gate.ts outcome LEASE-042 success
node --experimental-strip-types gate.ts stats
```

## Limits (it's a concept demo)

- The offline reviewer is just word lists, so it is easy to fool. The LLM reviewer is the realistic version but has not been tested here.
- No agent actually runs. "Approved" is where you would hand off to one.
- In a real system the schema would live in the ticketing tool (a form that can't be submitted incomplete), not in a script.
