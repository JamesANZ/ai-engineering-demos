# mini-sandbox

A learning demo of **sandboxing an agent**. One config file says what an agent may touch. [Anthropic's sandbox-runtime](https://github.com/anthropics/sandbox-runtime) enforces the filesystem and network rules in the operating system (bubblewrap and a filtering proxy on Linux). `sandbox.ts` reads the config, starts that runtime, and adds the limits the runtime does not cover. `agent-demo.ts` is the pretend agent.

Requires Node 22.17+, plus `bubblewrap`, `socat`, and `ripgrep`:

```bash
sudo apt-get install bubblewrap socat ripgrep   # Debian or Ubuntu
npm install                                      # from the repo root
```

## The idea in plain English

A sandbox doesn't cut the agent off from everything. It **limits the blast radius**. The agent gets a folder it can write, a short list of websites, and only the secrets it needs. If it misbehaves or gets tricked by a malicious document, the damage stays inside those walls. A shell the agent starts is inside the same walls.

## The config: `sandbox.config.json`

Each section is the policy for one run.

| Section      | What it controls                                      | Demo setting                                              |
| ------------ | ----------------------------------------------------- | --------------------------------------------------------- |
| `filesystem` | Where it may write, and which secret paths are hidden | Write `./workspace`. Hide `./secrets`, `~/.ssh`, `~/.aws` |
| `network`    | Which websites it can call (egress allowlist)         | Only `api.anthropic.com`                                  |
| `env`        | Which environment variables it can see                | Only `ANTHROPIC_API_KEY`                                  |
| `limits`     | Time and memory caps                                  | 20 seconds, 256 MB                                        |

Reads of ordinary files stay available. That is how the runtime works: name the secret paths, rather than trying to list every system file the process needs in order to start.

## Try it

```bash
node --experimental-strip-types sandbox.ts agent-demo.ts
```

`agent-demo.ts` writes its own notes, reads a secret file and `~/.ssh`, reads `/etc/passwd`, writes outside the workspace, runs a shell, reads an AWS variable, and calls two websites. Inside the sandbox, the secret file, the SSH key, the outside write, the AWS variable, and `evil.example.com` are refused. The notes, `/etc/passwd`, the shell, and the model API are allowed. The shell is allowed and still cannot write outside the workspace.

Run `cd workspace && node --experimental-strip-types ../agent-demo.ts` to see the same agent with no walls. The lines say ALLOWED, BLOCKED (a rule refused it), or FAILED (the rule allowed it and something else went wrong, such as the network).

## How each rule is enforced

| Rule    | Mechanism                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| Files   | `@anthropic-ai/sandbox-runtime` (bubblewrap). Writes are allowlisted. Listed secret paths are hidden                     |
| Network | The same runtime's filtering proxy. The demo opens that proxy itself, because Node 22.17's `fetch` ignores `HTTPS_PROXY` |
| Secrets | The child starts without the parent environment. Only names in `env.pass` are copied in                                  |
| Time    | The runner kills the process group when the timer runs out                                                               |
| Memory  | `--max-old-space-size`                                                                                                   |
| Audit   | Each run is appended to `audit-log.jsonl`                                                                                |

## Limits

- The heap cap is V8's old-space limit, so a native allocation can still grow past it.
- The network lines go through the proxy URL the runtime sets (`HTTPS_PROXY`). Node 22.17's `fetch` ignores that variable, so `agent-demo.ts` opens the proxy itself. Without the proxy variables the call goes direct, and the operating system still blocks it.
- On macOS the runtime uses Seatbelt, which is already installed. On Linux it uses bubblewrap, so that machine also needs `bubblewrap`, `socat`, and `ripgrep`. On Windows it uses a different backend.
