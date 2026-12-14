/**
 * @title Test-after-edit hook
 * @notice Runs the test suite after the agent edits a source or test file, so failures show up immediately.
 * @dev Exit 0 when the edit was not code, or when tests pass. Exit 2 sends the tail of the test output
 *      back to the agent. Claude Code treats exit 2 as "the tool failed, here is why".
 */
import { spawnSync } from "node:child_process";
import { HOOK_EXIT } from "./hook-exit.ts";
import { readStdinJson } from "./stdin.ts";

interface HookInput {
  tool_input?: { file_path?: string };
}

function fileFrom(input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const toolInput = (input as HookInput).tool_input;
  return typeof toolInput?.file_path === "string" ? toolInput.file_path : "";
}

const file = fileFrom(readStdinJson());

// Markdown plans and notes are edited often. Only code edits are worth a test run.
if (!/[\\/](src|test)[\\/].*\.(ts|js|mts|cts)$/.test(file)) {
  process.exit(HOOK_EXIT.allow);
}

const projectDir = process.env.CLAUDE_PROJECT_DIR;
if (!projectDir) {
  console.error(
    "CLAUDE_PROJECT_DIR is not set, so the test hook cannot find the project.",
  );
  process.exit(HOOK_EXIT.block);
}

const result = spawnSync("npm", ["test", "--silent"], {
  cwd: projectDir,
  encoding: "utf8",
  timeout: 60_000,
});

if (result.status !== 0) {
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.slice(-2000);
  console.error(`Tests failing after editing ${file}:\n${output}`);
  process.exit(HOOK_EXIT.block);
}

process.exit(HOOK_EXIT.allow);
