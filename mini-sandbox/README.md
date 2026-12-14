# mini-sandbox

A learning demo of **sandboxing an agent**. One readable config file says what an agent may touch, and a small runner enforces it. Node 22.17+, no dependencies. `sandbox.ts` turns the config into process flags. `guard.ts` is the only network check, and its NatSpec says why that is not enough on its own. `agent-demo.ts` is the pretend agent.

## The idea in plain English

A sandbox doesn't cut the agent off from everything. It **limits the blast radius**. The agent gets its own folder, a short list of websites, only the secrets it needs, and a time limit. If it misbehaves or gets tricked by a malicious document, the damage stays inside those walls.

## The config: `sandbox.config.json`

This is the whole point of the demo. Each section says what's allowed, and **everything not listed is denied**.

| Section      | What it controls                                 | Demo setting             |
| ------------ | ------------------------------------------------ | ------------------------ |
| `filesystem` | Which folders it can read and write              | Only `./workspace`       |
| `network`    | Which websites it can call (egress allowlist)    | Only `api.anthropic.com` |
| `env`        | Which environment variables (secrets) it can see | Only `ANTHROPIC_API_KEY` |
| `process`    | Whether it can launch shells or other programs   | No                       |
| `limits`     | Time and memory caps                             | 20 seconds, 256 MB       |

## Try it

```bash
node --experimental-strip-types sandbox.ts agent-demo.ts
```

`agent-demo.ts` is a pretend agent that tries nine things: writing its own notes, reading your SSH keys and `/etc/passwd`, writing elsewhere, running a shell, reading a secret, sending data to an unknown site, and calling the model API. Inside the sandbox, only the allowed ones succeed. Run `cd workspace && node --experimental-strip-types ../agent-demo.ts` to see the same agent without the sandbox. The lines say ALLOWED, BLOCKED (a rule refused it), or FAILED (the rule allowed it and something else went wrong, such as the network).

## How each rule is enforced

| Rule            | Mechanism                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------- |
| Files           | Node's built-in permission model (`--permission --allow-fs-read/--allow-fs-write`)          |
| Shells/programs | The same permission model. Spawning is denied unless `--allow-child-process` is set         |
| Network         | `guard.ts` wraps `fetch()` and checks each host against the allowlist                       |
| Secrets         | The child process starts with an empty environment, and only listed variables are copied in |
| Time            | The runner kills the process when the timer runs out                                        |
| Memory          | `--max-old-space-size`                                                                      |
| Audit           | Each run is appended to `audit-log.jsonl`                                                   |

## Limits: this is a teaching sandbox, not a security boundary

- It only sandboxes **Node scripts**, and the network guard only covers `fetch()`. Code using raw sockets would bypass it.
- Real sandboxes enforce rules at the **operating system level**, so they work for any program. Ready-made options include:
  - **Anthropic's Sandbox Runtime (`srt`)**: an open-source CLI and library with a JSON settings file of allowed domains and filesystem rules. It uses Seatbelt on macOS and bubblewrap on Linux, plus a filtering proxy for network access. It's what Claude Code's sandboxing builds on.
  - **Containers** (Docker, Dev Containers) with network rules, for heavier isolation.
  - **Micro-VMs or hosted sandboxes** (Firecracker, gVisor, E2B, Daytona) for running untrusted code at scale.
