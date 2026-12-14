#!/usr/bin/env bash
# Runs every learning demo the way its README tells you to.
# Some steps are supposed to exit non-zero: a leak, a rejected spec, a blocked command.
# ./run-overnight.sh is not included. It starts real Claude sessions.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# The tour stays offline. A direct run of a demo reads .env and can call a paid model.
export AI_DEMOS_OFFLINE=1
NODE=(node --experimental-strip-types --disable-warning=ExperimentalWarning)
only="${1:-all}"

run() {
  local id="$1"
  local expect="$2"
  local dir="$3"
  local shown="$4"
  local blurb="$5"
  shift 5
  if [[ "$only" != "all" && "$only" != "$id" ]]; then
    return 0
  fi
  printf '\n======== %s ========\n%s\n$ %s\n\n' "$id" "$blurb" "$shown"
  set +e
  (cd "$dir" && "$@")
  local code=$?
  set -e
  if [[ "$code" -ne "$expect" ]]; then
    echo
    echo "Stopped: this step exited $code. Expected $expect."
    exit 1
  fi
  if [[ "$expect" -ne 0 ]]; then
    echo
    echo "Exit $code is the result this step is there to show."
  fi
}

run jury 0 "$ROOT/llm-jury" \
  "node --experimental-strip-types jury.ts example.json --mock" \
  "Fake judges compare four answers, then one ranking is fitted. No API key." \
  "${NODE[@]}" jury.ts example.json --mock

run chunker 0 "$ROOT/md-chunker" \
  "node --experimental-strip-types chunk.ts contract.md" \
  "Cut the sample lease three ways: fixed size, one chunk per clause, and small clause plus its section." \
  "${NODE[@]}" chunk.ts contract.md

run chunker 0 "$ROOT/md-chunker" \
  'node --experimental-strip-types chunk.ts contract.md --query "who pays for repairs to the roof"' \
  "Search those small clauses, then print the whole section a model would receive." \
  "${NODE[@]}" chunk.ts contract.md --query "who pays for repairs to the roof"

run chunker 0 "$ROOT/md-chunker" \
  "node --experimental-strip-types regex-split.ts messy.txt --max 200" \
  "Find clause boundaries in messy legal text, and split a long clause at its sub-clauses." \
  "${NODE[@]}" regex-split.ts messy.txt --max 200

run chunker 0 "$ROOT/md-chunker" \
  "node --experimental-strip-types rag-index.ts build contract.md" \
  "Build the meaning index and the keyword index for the lease." \
  "${NODE[@]}" rag-index.ts build contract.md

run chunker 0 "$ROOT/md-chunker" \
  'node --experimental-strip-types rag-index.ts search "who fixes the roof"' \
  "Search that index three ways: meaning, keyword, and a merge of the two." \
  "${NODE[@]}" rag-index.ts search "who fixes the roof"

run embed 0 "$ROOT/hf-embed" \
  "node --experimental-strip-types embed.ts" \
  "Turn the lease clauses into vectors with a local model, then rank the built-in questions." \
  "${NODE[@]}" embed.ts

run embed 0 "$ROOT/hf-embed" \
  'node --experimental-strip-types embed.ts "Can I paint the walls?"' \
  "Same model, one question of your own." \
  "${NODE[@]}" embed.ts "Can I paint the walls?"

run secure-rag 0 "$ROOT/secure-rag" \
  "node --experimental-strip-types demo.ts" \
  "Ask the same kinds of questions as four people. Compare search-everything with filter-first." \
  "${NODE[@]}" demo.ts

run secure-rag 0 "$ROOT/secure-rag" \
  "node --experimental-strip-types eval.ts" \
  "Prove the filter: nobody should receive a document they cannot open." \
  "${NODE[@]}" eval.ts

run secure-rag 1 "$ROOT/secure-rag" \
  "node --experimental-strip-types eval.ts --naive" \
  "The same proof with the filter turned off. Exit 1 means restricted text reached the prompt." \
  "${NODE[@]}" eval.ts --naive

run spec-gate 1 "$ROOT/spec-gate" \
  "node --experimental-strip-types gate.ts check specs/incomplete.json" \
  "Reject a spec that is missing fields. An agent should not start on this." \
  "${NODE[@]}" gate.ts check specs/incomplete.json

run spec-gate 1 "$ROOT/spec-gate" \
  "node --experimental-strip-types gate.ts check specs/vague.json" \
  "Send back a complete spec whose wording cannot be checked." \
  "${NODE[@]}" gate.ts check specs/vague.json

run spec-gate 0 "$ROOT/spec-gate" \
  "node --experimental-strip-types gate.ts check specs/good.json" \
  "Approve a spec that says what done looks like." \
  "${NODE[@]}" gate.ts check specs/good.json

run spec-gate 0 "$ROOT/spec-gate" \
  "node --experimental-strip-types gate.ts outcome LEASE-042 success" \
  "Record that the approved spec's run succeeded." \
  "${NODE[@]}" gate.ts outcome LEASE-042 success

run spec-gate 0 "$ROOT/spec-gate" \
  "node --experimental-strip-types gate.ts stats" \
  "Show which spec problems come up most, and whether approved specs still needed rework." \
  "${NODE[@]}" gate.ts stats

run sandbox 0 "$ROOT/mini-sandbox" \
  "node --experimental-strip-types sandbox.ts agent-demo.ts" \
  "Run the pretend agent inside the sandbox. Secret reads, outside writes, and evil.example.com should be BLOCKED. The notes file and the model API should be ALLOWED." \
  "${NODE[@]}" sandbox.ts agent-demo.ts

run sandbox 0 "$ROOT/mini-sandbox/workspace" \
  "cd workspace && node --experimental-strip-types ../agent-demo.ts" \
  "The same attempts with no sandbox, so you can see which lines were the walls." \
  "${NODE[@]}" ../agent-demo.ts

run long-agent 0 "$ROOT/long-agent" \
  "npm test" \
  "The project is still empty on purpose. The smoke test checks that the library loads." \
  npm test

run long-agent 2 "$ROOT/long-agent" \
  "echo '{\"tool_input\":{\"command\":\"rm -rf src\"}}' | node --experimental-strip-types .claude/hooks/guard-bash.ts" \
  "The bash hook, without Claude. Exit 2 means it blocked the recursive delete." \
  bash -c 'echo "{\"tool_input\":{\"command\":\"rm -rf src\"}}" | node --experimental-strip-types --disable-warning=ExperimentalWarning .claude/hooks/guard-bash.ts'

if [[ "$only" == "all" || "$only" == "long-agent" ]]; then
  bash -n "$ROOT/long-agent/run-overnight.sh"
  printf '\n%s\n' "Not starting long-agent/run-overnight.sh. That command launches real Claude sessions, commits in that folder, and can spend the budget written in the script. Run it from long-agent when you want that loop."
fi

if [[ "$only" != "all" && "$only" != "jury" && "$only" != "chunker" && "$only" != "embed" && "$only" != "secure-rag" && "$only" != "spec-gate" && "$only" != "sandbox" && "$only" != "long-agent" ]]; then
  echo "Unknown demo: $only"
  echo "Use: jury, chunker, embed, secure-rag, spec-gate, sandbox, long-agent"
  exit 1
fi

echo
echo "Done."
