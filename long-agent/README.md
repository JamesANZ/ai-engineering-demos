# long-agent: a skeleton for long-running Claude Code agents

A learning skeleton. A made-up project (`deadline-calc`, a lease notice-deadline calculator) is set up so Claude Code can build it **unattended across many sessions**. The code starts empty: the point is the setup around it.

## The idea in plain English

Agents fall apart on long jobs because their working memory (the context window) fills up, they forget early decisions, and they loop or drift. The fix is to stop relying on the agent's memory:

- **Write the memory down.** A plan file says what to do; a progress file says what's done. Every session starts by reading both.
- **Keep sessions short and fresh.** One milestone per session, then a brand-new session. No context bloat.
- **Check the work automatically.** Tests run after every edit, and the agent can't declare itself done while tests fail.
- **Put walls around it.** Allow and deny lists, a command guard, and turn and budget caps.
- **Save checkpoints.** Each session's work is committed, so any bad step can be rolled back.

## What each file does

| File                                 | Role                                                                                                                                                                | Analogy                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `CLAUDE.md`                          | Standing brief that Claude reads automatically every session: how to work, the rules, and what "done" means                                                         | Job description                     |
| `PLAN.md`                            | The job split into 5 milestones with acceptance tests                                                                                                               | Project plan                        |
| `PROGRESS.md`                        | The agent's notebook. It appends an entry per session, plus any blockers                                                                                            | Shift handover notes                |
| `.claude/settings.json`              | **Permissions** (what it may do without asking, and what's always denied) and **hooks** (scripts that fire on events)                                               | Building access card                |
| `.claude/hooks/guard-bash.ts`        | `PreToolUse` hook: checks every shell command _before_ it runs and blocks rm -rf, git push, curl and similar                                                        | Security guard                      |
| `.claude/hooks/run-tests.ts`         | `PostToolUse` hook: runs the tests _after_ every code edit and shows failures to the agent immediately                                                              | Spell-checker that runs as you type |
| `.claude/hooks/check-before-stop.ts` | `Stop` hook: when the agent says it's finished, it checks that the tests pass and `PROGRESS.md` was updated, otherwise sends it back to work                        | Supervisor sign-off                 |
| `run-overnight.sh`                   | The outer loop. It starts one headless session per milestone, commits after each, and stops when the plan is done, a blocker is recorded, or the session cap is hit | Shift scheduler                     |

## How a run flows

```
run-overnight.sh
  └─ loop: is there an unchecked milestone in PLAN.md?
       ├─ claude -p "Do the next milestone"  (fresh session, capped turns and budget)
       │     ├─ reads CLAUDE.md, PLAN.md, PROGRESS.md
       │     ├─ writes tests + code   → PostToolUse hook runs tests after each edit
       │     ├─ runs commands         → PreToolUse hook guards each one
       │     └─ tries to stop         → Stop hook: tests pass? progress noted? else keep going
       ├─ git commit (checkpoint)
       └─ blocker in PROGRESS.md? → stop and wait for a human
```

## Try it

Requirements: Node 22.17+, git, and Claude Code installed and logged in. The library and the hooks are TypeScript, run with `node --experimental-strip-types` (see `npm test`). Public functions the agent adds should use NatSpec (`@notice`, `@dev`, `@param`, `@return`), as `CLAUDE.md` requires.

```bash
npm test                  # passes: only a smoke test exists so far
./run-overnight.sh        # the agent builds M1 to M5, one session each
git log --oneline         # one checkpoint per session
cat PROGRESS.md           # what it did and decided
```

Knobs: `MAX_SESSIONS=8 MAX_TURNS=40 BUDGET_USD=3 MODEL=sonnet ./run-overnight.sh`

You can also try the hooks on their own, without Claude:

```bash
export CLAUDE_PROJECT_DIR=$PWD
echo '{"tool_input":{"command":"rm -rf src"}}' | node --experimental-strip-types .claude/hooks/guard-bash.ts; echo "exit $?"   # 2 = blocked
```

## Settings worth knowing

- `--permission-mode acceptEdits` auto-approves file edits. Shell commands still need an `allow` rule, which is why `npm test` is listed.
- `deny` rules always win, and they block the agent from editing its own rules (`.claude/**`, `CLAUDE.md`).
- `--max-turns` and `--max-budget-usd` only apply in `-p` (headless) mode.
- `--dangerously-skip-permissions` skips all prompts. Only use it inside a sandbox or container.

## Limits (it's a learning skeleton)

- The hooks, settings file and runner script were tested here, but a full run with Claude itself was not, since Claude Code wasn't available in the environment where this was built.
- `guard-bash.ts` is a pattern list, so it's easy to get around. Real isolation comes from running all of this inside a sandbox (see `mini-sandbox`, which uses Anthropic's sandbox-runtime).
- Claude Code changes quickly. If a flag errors, check `claude --help` and the docs at code.claude.com.
