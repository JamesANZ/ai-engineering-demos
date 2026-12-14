#!/usr/bin/env -S node --experimental-strip-types
/**
 * @title Sandbox runner
 * @notice Runs a command inside Anthropic's sandbox-runtime, then applies the limits that runtime does not.
 *
 *   node --experimental-strip-types sandbox.ts agent-demo.ts
 *   node --experimental-strip-types sandbox.ts agent-demo.ts --config my.config.json
 *
 * Filesystem and network rules come from sandbox.config.json and are enforced by
 * `@anthropic-ai/sandbox-runtime` (bubblewrap and a filtering proxy on Linux).
 * The runner adds the env allowlist, the wall-clock cap, and the V8 heap cap.
 */
import "../load-env.ts";
import { appendFileSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { z } from "zod";
import { SANDBOX_ACTIVE, SANDBOX_ENV } from "./marker.ts";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * @notice Policy for one run. Unknown keys (the "_why" notes) are ignored.
 * @dev `filesystem` and `network` are passed through to sandbox-runtime.
 *      `env` and `limits` are enforced here.
 */
const RunnerConfigSchema = z.object({
  filesystem: z.object({
    denyRead: z.array(z.string()).default([]),
    allowWrite: z.array(z.string()).min(1),
  }),
  network: z.object({
    allowedDomains: z.array(z.string()),
  }),
  env: z.object({
    pass: z.array(z.string()).default([]),
  }),
  limits: z.object({
    timeoutSeconds: z.number().positive(),
    maxMemoryMB: z.number().positive(),
  }),
});

type RunnerConfig = z.infer<typeof RunnerConfigSchema>;

/**
 * @notice Load a config file. Paths are resolved later, against the file's own directory.
 */
function readConfig(path: string): RunnerConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  const result = RunnerConfigSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `${path} must include filesystem.allowWrite, network.allowedDomains, and limits.timeoutSeconds / limits.maxMemoryMB.`,
    );
  }
  return result.data;
}

/**
 * @notice Leave "~/..." for the runtime to expand. Resolve every other path from the config directory.
 */
function policyPath(configDir: string, path: string): string {
  if (path.startsWith("~")) return path;
  return isAbsolute(path) ? path : resolve(configDir, path);
}

/**
 * @notice Quote one shell word. The runtime runs the agent command through a shell.
 */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * @notice Environment variable names that are safe to prefix onto a shell command.
 */
function assertEnvName(name: string): void {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`Refusing to pass environment variable "${name}".`);
  }
}

interface RunSummary {
  script: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  seconds: number;
  at: string;
}

function printPolicy(config: RunnerConfig): void {
  const denied = config.filesystem.denyRead.join(", ") || "(none)";
  const writes = config.filesystem.allowWrite.join(", ") || "(none)";
  const domains = config.network.allowedDomains.join(", ") || "(none)";
  const passedEnv = config.env.pass.join(", ") || "(none)";
  console.log("SANDBOX starting with sandbox-runtime:");
  console.log(`  files:   hide ${denied} | write ${writes}`);
  console.log(`  network: ${domains}`);
  console.log(`  env:     ${passedEnv}`);
  console.log(
    `  limits:  ${config.limits.timeoutSeconds}s, ${config.limits.maxMemoryMB} MB\n`,
  );
}

/**
 * @notice The command that runs inside the sandbox.
 * @dev The runtime keeps the parent environment, so `env -i` drops it and copies
 *      back only the proxy variables the runtime just set, plus the names in
 *      `env.pass`. The agent reads HTTPS_PROXY itself. Node 22.17's fetch does not.
 */
function agentCommand(config: RunnerConfig, scriptPath: string): string {
  const preserved = [
    "PATH",
    "HOME",
    "USER",
    "HTTP_PROXY",
    "http_proxy",
    "HTTPS_PROXY",
    "https_proxy",
    "ALL_PROXY",
    "all_proxy",
    "NO_PROXY",
    "no_proxy",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
  ];
  // "$$" is one "$" in this template, so the inner shell expands the proxy values.
  const keep = preserved.map((name) => `${name}="$${name}"`).join(" ");
  const passed: string[] = [];
  for (const name of config.env.pass) {
    assertEnvName(name);
    const value = process.env[name];
    if (value !== undefined) passed.push(`${name}=${shellQuote(value)}`);
  }
  return [
    "env -i",
    keep,
    `${SANDBOX_ENV}=${SANDBOX_ACTIVE}`,
    ...passed,
    "node",
    "--experimental-strip-types",
    "--disable-warning=ExperimentalWarning",
    "--disable-warning=UNDICI-EHPA",
    `--max-old-space-size=${config.limits.maxMemoryMB}`,
    shellQuote(scriptPath),
  ].join(" ");
}

async function main(): Promise<void> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      options: { config: { type: "string" } } as const,
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    console.error(
      "Usage: node --experimental-strip-types sandbox.ts <agent-script.ts> [--config file.json]",
    );
    process.exit(1);
  }

  const script = parsed.positionals[0];
  if (!script) {
    console.error(
      "Usage: node --experimental-strip-types sandbox.ts <agent-script.ts> [--config file.json]",
    );
    process.exit(1);
  }

  const configArg = parsed.values.config;
  const configPath =
    typeof configArg === "string"
      ? resolve(configArg)
      : resolve(here, "sandbox.config.json");
  const config = readConfig(configPath);
  const configDir = dirname(configPath);
  const scriptPath = resolve(script);
  const workDirectory = policyPath(
    configDir,
    config.filesystem.allowWrite[0] ?? ".",
  );
  printPolicy(config);

  const dependencyCheck = SandboxManager.checkDependencies();
  if (dependencyCheck.errors.length > 0) {
    console.error(dependencyCheck.errors.join("\n"));
    process.exit(1);
  }
  for (const warning of dependencyCheck.warnings) {
    console.error(`Warning: ${warning}`);
  }

  await SandboxManager.initialize({
    network: {
      allowedDomains: config.network.allowedDomains,
      deniedDomains: [],
    },
    filesystem: {
      denyRead: config.filesystem.denyRead.map((path) =>
        policyPath(configDir, path),
      ),
      allowWrite: config.filesystem.allowWrite.map((path) =>
        policyPath(configDir, path),
      ),
      denyWrite: [],
    },
  });

  const started = Date.now();
  const wrapped = await SandboxManager.wrapWithSandbox(
    agentCommand(config, scriptPath),
  );
  const child = spawn(wrapped, {
    shell: true,
    cwd: workDirectory,
    stdio: "inherit",
    detached: true,
  });

  const timer = setTimeout(() => {
    console.log("\nSANDBOX: time limit reached, killing agent");
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
  }, config.limits.timeoutSeconds * 1000);

  child.on("error", (error) => {
    clearTimeout(timer);
    console.error(`SANDBOX could not start the agent: ${error.message}`);
    void SandboxManager.reset();
    process.exit(1);
  });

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
    void SandboxManager.reset();
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  void SandboxManager.reset();
  process.exit(1);
});
