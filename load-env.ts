/**
 * @title Root env file
 * @notice Copy unset variables from the repo's .env into process.env.
 * @dev Values already in the environment win, so a shell export overrides the file.
 *      Set AI_DEMOS_OFFLINE=1 to skip the file. `npm run demos` does that, so the
 *      free tour stays on fake judges, the toy embedder, and the word-list reviewer.
 *      A direct run of a demo reads .env, which is how the live model calls get their keys.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.AI_DEMOS_OFFLINE !== "1") {
  const envFile = resolve(dirname(fileURLToPath(import.meta.url)), ".env");
  if (existsSync(envFile)) {
    for (const rawLine of readFileSync(envFile, "utf8").split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const body = line.startsWith("export ") ? line.slice(7).trim() : line;
      const eq = body.indexOf("=");
      if (eq <= 0) continue;
      const key = body.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined) continue;
      let value = body.slice(eq + 1).trim();
      if (value.startsWith('"') && value.endsWith('"')) {
        value = value
          .slice(1, -1)
          .replaceAll("\\n", "\n")
          .replaceAll('\\"', '"')
          .replaceAll("\\\\", "\\");
      } else if (value.startsWith("'") && value.endsWith("'")) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}
