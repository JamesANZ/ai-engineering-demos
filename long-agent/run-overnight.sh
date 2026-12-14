#!/usr/bin/env bash
# The outer loop: runs one fresh headless Claude session per milestone until PLAN.md is done.
# Fresh sessions keep the context window clean; PLAN.md and PROGRESS.md carry memory between them.
# Run it inside a sandbox or container (see mini-sandbox) when you leave it unattended.
#   ./run-overnight.sh
set -euo pipefail
cd "$(dirname "$0")"

MAX_SESSIONS=${MAX_SESSIONS:-8}      # hard stop on the whole job
MAX_TURNS=${MAX_TURNS:-40}           # per session: limits agentic turns
BUDGET_USD=${BUDGET_USD:-3}          # per session: stops once estimated spend hits this
MODEL=${MODEL:-sonnet}

echo "Overnight loop: one fresh Claude session per unchecked milestone in PLAN.md."
echo "Up to $MAX_SESSIONS sessions. Each one uses model '$MODEL', at most $MAX_TURNS turns, and about \$$BUDGET_USD."
echo "After each session, this folder is committed so a bad step can be rolled back."
if ! command -v claude >/dev/null 2>&1; then
  echo "claude is not on PATH. Install Claude Code, log in, then run this again."
  exit 1
fi

for i in $(seq 1 "$MAX_SESSIONS"); do
  if ! grep -q '^- \[ \]' PLAN.md; then
    echo "All milestones done after $((i-1)) session(s)."; exit 0
  fi
  NEXT=$(grep -m1 '^- \[ \]' PLAN.md)
  echo "=== Session $i: $NEXT"
  export SESSION_STARTED_MS=$(($(date +%s) * 1000))   # read by the Stop hook

  # -p                 headless: no human in the loop
  # --permission-mode  acceptEdits: file edits are auto-approved; shell commands still need an allow rule
  # --max-turns / --max-budget-usd: per-session guardrails
  # --output-format json: machine-readable result with cost, saved to logs/
  mkdir -p logs
  claude -p "Follow CLAUDE.md. Do the next unchecked milestone in PLAN.md, then stop." \
    --model "$MODEL" \
    --permission-mode acceptEdits \
    --max-turns "$MAX_TURNS" \
    --max-budget-usd "$BUDGET_USD" \
    --output-format json > "logs/session-$i.json" || echo "Session $i exited non-zero (see logs/session-$i.json)"

  # Checkpoint: commit whatever the session produced, so any step can be rolled back.
  # Only this folder. The prototypes live in one repo, so a repo-wide add would
  # checkpoint unrelated demos along with this session.
  git add -A -- . && git commit -qm "agent session $i: ${NEXT:6:60}" || echo "(nothing to commit)"

  # Stop early if the agent recorded a blocker: a human needs to look.
  if sed -n '/^## Blockers/,$p' PROGRESS.md | grep -q '^- '; then
    echo "Blocker recorded in PROGRESS.md. Stopping for human review."; exit 1
  fi
done
echo "Hit MAX_SESSIONS=$MAX_SESSIONS with milestones left. Check PROGRESS.md."
