/**
 * @title Test-after-edit hook
 * @notice Runs the test suite after the agent edits a source or test file, so failures show up immediately.
 * @dev Exit 0 when the edit was not code, or when tests pass. Exit 2 sends the tail of the test output
 *      back to the agent. Claude Code treats exit 2 as "the tool failed, here is why".
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

interface HookInput {
  tool_input?: { file_path?: string };
}

const input = JSON.parse(readFileSync(0, "utf8")) as HookInput;
const file = input.tool_input?.file_path ?? "";

// Markdown plans and notes are edited often. Only code edits are worth a test run.
if (!/[\\/](src|test)[\\/].*\.(ts|js|mts|cts)$/.test(file)) {
  process.exit(0);
}

const result = spawnSync("npm", ["test", "--silent"], {
  cwd: process.env.CLAUDE_PROJECT_DIR,
  encoding: "utf8",
  timeout: 60_000,
});

if (result.status !== 0) {
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.slice(-2000);
  console.error(`Tests failing after editing ${file}:\n${output}`);
  process.exit(2);
}

process.exit(0);
