# AI engineering notes

Small learning prototypes from a Lead AI Engineer interview. One folder per topic. The code is written to be read: modules and functions use NatSpec comments.

- `@notice` says what the function is for, in plain English.
- `@dev` says how it works, and where the teaching version falls short of a real system.
- `@param` and `@return` name the inputs and outputs.

Run them with Node 22.17 or newer. Type stripping erases the types and runs the file. There is no compile step.

```bash
node --experimental-strip-types path/to/file.ts
```

`npm install` at the repo root, then `npm run typecheck`, checks the types without running anything. Only `hf-embed` needs its own `npm install`, because it downloads a local embedding model.

| Folder         | Topic                                                                                                | Start with                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `llm-jury`     | Evals: an LLM-as-a-judge jury with a reliability weight per judge (BT-sigma style)                   | `node --experimental-strip-types jury.ts example.json --mock`    |
| `md-chunker`   | RAG: chunking, regex clause splitting, embeddings, dense/keyword/hybrid search                       | `node --experimental-strip-types chunk.ts contract.md`           |
| `hf-embed`     | RAG: free local embeddings from Hugging Face (all-MiniLM-L6-v2)                                      | `npm install && node --experimental-strip-types embed.ts`        |
| `spec-gate`    | Agent-first execution: schema check, reviewer check, and a feedback loop for task specs              | `node --experimental-strip-types gate.ts check specs/vague.json` |
| `mini-sandbox` | Sandboxing: one config controls files, network, secrets, processes, and limits                       | `node --experimental-strip-types sandbox.ts agent-demo.ts`       |
| `long-agent`   | Long-running agents: Claude Code skeleton with a plan, progress file, hooks, and an overnight runner | `./run-overnight.sh` (needs Claude Code)                         |
| `secure-rag`   | Access control: permission-aware retrieval, ethical walls, an audit log, and access-control evals    | `node --experimental-strip-types demo.ts`                        |
| `specs/`       | Team Cheat Sheet feature specs: Skill Card Self-Test, and Gap Finder + Living Cards                  | read in any editor                                               |

Commands above are run from inside that folder.

Checked here: typecheck, the mock jury, the chunker and index, the spec gate, the secure-rag eval (pass) and the naive eval (fail, on purpose), the sandbox, the long-agent smoke test, and a live `hf-embed` query ("Who fixes the roof?" lands on the landlord's structural-repair clause). Not run here: llm-jury and spec-gate with real API keys, and long-agent with Claude Code itself.
