/**
 * @title Stop hook
 * @notice When the agent says it is finished, check the definition of done before letting it stop.
 * @dev Done means `npm test` passes and PROGRESS.md was touched during this session.
 *      Exit 2 sends the agent back to work with the reason. If it was already sent back once
 *      in this stop attempt (`stop_hook_active`), let it stop, so a stubborn failure cannot loop forever.
 *      run-overnight.sh sets SESSION_STARTED_MS to the session's start time in milliseconds.
 */
import { readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

interface HookInput {
  stop_hook_active?: boolean;
}

const input = JSON.parse(readFileSync(0, "utf8")) as HookInput;
if (input.stop_hook_active) process.exit(0);

const projectDir = process.env.CLAUDE_PROJECT_DIR;
if (!projectDir) {
  console.error(
    "CLAUDE_PROJECT_DIR is not set, so the stop hook cannot find the project.",
  );
  process.exit(2);
}

const problems: string[] = [];

const tests = spawnSync("npm", ["test", "--silent"], {
  cwd: projectDir,
  encoding: "utf8",
  timeout: 60_000,
});
if (tests.status !== 0) {
  problems.push(
    "npm test is failing. Fix it, or record a blocker in PROGRESS.md.",
  );
}

const sessionStart = Number(process.env.SESSION_STARTED_MS || 0);
if (sessionStart > 0) {
  const progressUpdatedAt = statSync(join(projectDir, "PROGRESS.md")).mtimeMs;
  if (progressUpdatedAt < sessionStart) {
    problems.push(
      "PROGRESS.md hasn't been updated this session. Add your entry before stopping.",
    );
  }
}

if (problems.length > 0) {
  console.error(`Not done yet:\n- ${problems.join("\n- ")}`);
  process.exit(2);
}

process.exit(0);
