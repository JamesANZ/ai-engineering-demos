/**
 * @title Bash guard
 * @notice Runs before every shell command the agent tries. Exit code 2 blocks the command.
 * @dev Claude Code sends the planned call as JSON on stdin. Stderr is shown to the agent as the reason.
 *      This is a second net behind the deny rules in settings.json. It is a pattern list, so it is
 *      easy to phrase around. Real isolation is a sandbox around the whole process (see mini-sandbox).
 *
 *   echo '{"tool_input":{"command":"rm -rf src"}}' | node --experimental-strip-types .claude/hooks/guard-bash.ts
 */
import { readFileSync } from "node:fs";

interface HookInput {
  tool_input?: { command?: string };
}

/**
 * @notice Commands that must not run, and the plain-English reason shown to the agent.
 * @dev The runner script owns git. Network tools and writes into system folders are out of scope
 *      for a library that only calculates dates.
 */
const BLOCKED: Array<[RegExp, string]> = [
  [/\brm\s+-\w*r/, "recursive deletes"],
  [
    /\bgit\s+(push|reset\s+--hard|clean)/,
    "git history changes (the runner script owns git)",
  ],
  [/\b(curl|wget|ssh|scp)\b/, "network tools"],
  [/>\s*\/(etc|usr|bin)\//, "writing to system folders"],
  [/\bsudo\b/, "sudo"],
];

const input = JSON.parse(readFileSync(0, "utf8")) as HookInput;
const command = input.tool_input?.command ?? "";

for (const [pattern, why] of BLOCKED) {
  if (pattern.test(command)) {
    console.error(
      `Blocked by guard-bash hook: ${why} are not allowed in this repo. Command: ${command}`,
    );
    process.exit(2);
  }
}

process.exit(0);
