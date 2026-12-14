/**
 * @title Bash guard
 * @notice Runs before every shell command the agent tries. Exit code 2 blocks the command.
 * @dev Claude Code sends the planned call as JSON on stdin. Stderr is shown to the agent as the reason.
 *      This is a second net behind the deny rules in settings.json. It is a pattern list, so it is
 *      easy to phrase around. Real isolation is a sandbox around the whole process (see mini-sandbox).
 *
 *   echo '{"tool_input":{"command":"rm -rf src"}}' | node --experimental-strip-types .claude/hooks/guard-bash.ts
 */
import { HOOK_EXIT } from "./hook-exit.ts";
import { readStdinJson } from "./stdin.ts";

interface HookInput {
  tool_input?: { command?: string };
}

/**
 * @notice Commands that must not run, and the plain-English reason shown to the agent.
 * @dev The runner script owns git. Network tools and writes into system folders are out of scope
 *      for a library that only calculates dates.
 */
const BLOCKED: Array<[RegExp, string]> = [
  [/\brm\s+(?:-\S*r\S*|--recursive)\b/, "recursive deletes"],
  [
    /\bgit\s+(push|reset\s+--hard|clean)/,
    "git history changes (the runner script owns git)",
  ],
  [/\b(curl|wget|ssh|scp)\b/, "network tools"],
  [/>\s*\/(etc|usr|bin)\//, "writing to system folders"],
  [/\bsudo\b/, "sudo"],
];

function commandFrom(input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const toolInput = (input as HookInput).tool_input;
  return typeof toolInput?.command === "string" ? toolInput.command : "";
}

const command = commandFrom(readStdinJson());

for (const [pattern, why] of BLOCKED) {
  if (pattern.test(command)) {
    console.error(
      `Blocked by guard-bash hook: ${why} are not allowed in this repo. Command: ${command}`,
    );
    process.exit(HOOK_EXIT.block);
  }
}

process.exit(HOOK_EXIT.allow);
