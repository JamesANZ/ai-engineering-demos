/**
 * @title Hook stdin
 * @notice Read the JSON object Claude Code writes to a hook. Empty input is an empty object.
 * @dev A hook that throws a stack trace on bad input hides the reason from the agent. Exit 2
 *      with one line instead.
 */
import { readFileSync } from "node:fs";
import { HOOK_EXIT } from "./hook-exit.ts";

export function readStdinJson(): unknown {
  const raw = readFileSync(0, "utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    console.error("Hook expected JSON on stdin.");
    process.exit(HOOK_EXIT.block);
  }
}
