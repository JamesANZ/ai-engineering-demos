#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Sandbox runner
 * @notice Runs a Node script inside the limits written in sandbox.config.json.
 *
 *   node --experimental-strip-types sandbox.ts agent-demo.ts
 *   node --experimental-strip-types sandbox.ts agent-demo.ts --config my.config.json
 *
 * The config is the whole policy: files, websites, secrets, child processes, time, and memory.
 * Anything not listed is denied. This is a teaching sandbox for Node scripts, not an OS boundary.
 * See the README for what a real sandbox (Seatbelt, bubblewrap, a container, a micro-VM) adds.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @notice What the agent is allowed to touch. Every list is an allowlist. Empty means nothing.
 */
export interface SandboxConfig {
  filesystem: {
    /** Directories the agent may read. The script and the network guard are added automatically. */
    allowRead: string[];
    /** Directories the agent may write. The first one is also the working directory. */
    allowWrite: string[];
  };
  network: {
    /** Hosts `fetch` may call. A leading "*." allows subdomains, for example "*.example.com". */
    allowedDomains: string[];
  };
  env: {
    /** Environment variable names copied in from the parent. Every other variable stays invisible. */
    pass: string[];
  };
  process: {
    /** When false, the agent cannot spawn shells or other programs. */
    allowChildProcess: boolean;
  };
  limits: {
    /** Wall-clock cap. The runner kills the process when this elapses. */
    timeoutSeconds: number;
    /** V8 heap cap, passed as --max-old-space-size. */
    maxMemoryMB: number;
  };
}

const here = dirname(fileURLToPath(import.meta.url));

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * @notice Check that the JSON has the five sections the runner knows how to enforce.
 * @dev Extra keys (the "_why" notes in the sample config) are allowed and ignored.
 */
function isSandboxConfig(value: unknown): value is SandboxConfig {
  if (!isRecord(value)) return false;
  const { filesystem, network, env, process: processPolicy, limits } = value;
  if (
    !isRecord(filesystem) ||
    !isStringArray(filesystem.allowRead) ||
    !isStringArray(filesystem.allowWrite)
  ) {
    return false;
  }
  if (!isRecord(network) || !isStringArray(network.allowedDomains))
    return false;
  if (!isRecord(env) || !isStringArray(env.pass)) return false;
  if (
    !isRecord(processPolicy) ||
    typeof processPolicy.allowChildProcess !== "boolean"
  )
    return false;
  if (
    !isRecord(limits) ||
    typeof limits.timeoutSeconds !== "number" ||
    typeof limits.maxMemoryMB !== "number"
  ) {
    return false;
  }
  return filesystem.allowWrite.length > 0;
}

/**
 * @notice Load and check a config file. Paths inside it stay as written; the runner resolves them.
 */
function readConfig(path: string): SandboxConfig {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isSandboxConfig(parsed)) {
    throw new Error(
      `${path} must include filesystem.allowRead, filesystem.allowWrite (at least one path), network.allowedDomains, env.pass, process.allowChildProcess, and limits.`,
    );
  }
  return parsed;
}

interface RunSummary {
  script: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  seconds: number;
  at: string;
}

/**
 * @notice Flags that turn the config into Node's built-in permission model, plus the network guard.
 * @dev --permission denies every filesystem and process action that is not explicitly allowed.
 *      The agent script and guard.ts must be readable or the process cannot start.
 *      --experimental-strip-types lets this same Node run the TypeScript guard and agent.
 *      Network is not covered by --permission, so guard.ts wraps fetch. See that file.
 */
function nodeFlags(config: SandboxConfig, scriptPath: string): string[] {
  const absolute = (path: string): string => resolve(here, path);
  const readable = [
    ...config.filesystem.allowRead.map(absolute),
    scriptPath,
    absolute("guard.ts"),
  ];
  return [
    "--experimental-strip-types",
    "--permission",
    ...readable.map((path) => `--allow-fs-read=${path}`),
    ...config.filesystem.allowWrite.map(
      (path) => `--allow-fs-write=${absolute(path)}`,
    ),
    ...(config.process.allowChildProcess ? ["--allow-child-process"] : []),
    `--max-old-space-size=${config.limits.maxMemoryMB}`,
    "--import",
    absolute("guard.ts"),
  ];
}

/**
 * @notice An environment that starts empty, then receives only the names listed in the config.
 * @dev PATH is set to the system binaries so a mistaken allow-child-process still finds them,
 *      without copying the parent's PATH (which can contain secret-bearing entries).
 *      SANDBOX_ALLOWED_DOMAINS is how the runner tells guard.ts which hosts are legal.
 *      It is not a secret; it is the policy.
 */
function childEnv(config: SandboxConfig): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    SANDBOX_ALLOWED_DOMAINS: JSON.stringify(config.network.allowedDomains),
    PATH: "/usr/bin:/bin",
  };
  for (const name of config.env.pass) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

function printPolicy(config: SandboxConfig): void {
  const reads = config.filesystem.allowRead.join(", ") || "(none)";
  const writes = config.filesystem.allowWrite.join(", ") || "(none)";
  const domains = config.network.allowedDomains.join(", ") || "(none)";
  const passedEnv = config.env.pass.join(", ") || "(none)";
  const processes = config.process.allowChildProcess ? "allowed" : "blocked";
  console.log("SANDBOX starting with:");
  console.log(`  files:   read ${reads} | write ${writes}`);
  console.log(`  network: ${domains}`);
  console.log(`  env:     ${passedEnv}`);
  console.log(
    `  limits:  ${config.limits.timeoutSeconds}s, ${config.limits.maxMemoryMB} MB, child processes ${processes}\n`,
  );
}

function main(): void {
  const args = process.argv.slice(2);
  const script = args.find((arg) => !arg.startsWith("--"));
  if (!script) {
    console.error(
      "Usage: node --experimental-strip-types sandbox.ts <agent-script.ts> [--config file.json]",
    );
    process.exit(1);
  }
  const configFlag = args.indexOf("--config");
  const configPath =
    configFlag >= 0
      ? args[configFlag + 1]
      : resolve(here, "sandbox.config.json");
  if (!configPath) {
    console.error("--config needs a file path.");
    process.exit(1);
  }

  const config = readConfig(configPath);
  const scriptPath = resolve(script);
  const workDirectory = resolve(here, config.filesystem.allowWrite[0] ?? ".");
  printPolicy(config);

  const started = Date.now();
  const child = spawn(
    process.execPath,
    [...nodeFlags(config, scriptPath), scriptPath],
    {
      cwd: workDirectory,
      env: childEnv(config),
      stdio: "inherit",
    },
  );

  const timer = setTimeout(() => {
    console.log("\nSANDBOX: time limit reached, killing agent");
    child.kill("SIGKILL");
  }, config.limits.timeoutSeconds * 1000);

  child.on("exit", (code, signal) => {
    clearTimeout(timer);
    const summary: RunSummary = {
      script,
      code,
      signal,
      seconds: (Date.now() - started) / 1000,
      at: new Date().toISOString(),
    };
    appendFileSync(
      resolve(here, "audit-log.jsonl"),
      `${JSON.stringify(summary)}\n`,
    );
    console.log(
      `\nSANDBOX finished: exit ${code ?? signal} after ${summary.seconds.toFixed(1)}s (logged to audit-log.jsonl)`,
    );
  });
}

main();
