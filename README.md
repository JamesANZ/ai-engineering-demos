# AI engineering notes

Small learning prototypes from a Lead AI Engineer interview at a law firm. The interviewer said the hard problems are no longer "can the model write the code". They are: can you tell whether the result is good, can you see what several agents are doing, can you find the right document in a huge pile, and can an agent finish a whole task from a clear spec. Agents also need a sandbox, and some jobs need to run for hours.

Each folder below is one of those ideas, small enough to read in one sitting. Comments in the code use NatSpec: `@notice` says what a function is for, `@dev` says how it works and where the teaching version falls short, `@param` and `@return` name the inputs and outputs.

## 1. Evals: how do you know the answer is any good?

**The problem.** Once an agent can work for hours, you need a way to score what came back before you trust it. Public model benchmarks are a useful pattern. The same pattern, pointed at your own documents and questions, is the benchmark that matters for a firm.

**In this repo.** `llm-jury` asks several judges to compare answers in pairs, shows every pair twice with the order swapped, then fits one ranking. A judge who simply prefers the first box gets less influence. A judge whose verdicts line up with the others counts for more.

**What still needs a human.** The jury agrees with itself. If most judges share a bias, the ranking inherits it. A few human-marked answers are how you notice that. The offline demo uses fake judges, so you can see the maths without API keys.

## 2. Several agents at once: who is doing what?

**The problem.** One person can now have many agents in flight. The work gets lost when each agent lives in its own chat. The interviewer uses task boards, where agents pick up tickets, comment as they go, and hand the result back for review.

Two tools he named:

- [Paperclip](https://paperclip.ing/) models a company. Each agent has a role, one manager, and a budget. A goal becomes a tree of tasks. You can see who owns each task, what it cost, and where it is stuck. [Docs](https://docs.paperclip.ing/guides/welcome/key-concepts/).
- [Multica](https://multica.ai/) is a shared board for people and agents. You assign an issue the way you would assign it to a colleague. A [squad](https://multica.ai/docs/squads) has a leader who routes the work. A person approves before it ships. [Repo](https://github.com/multica-ai/multica).

**In this repo.** There is no Paperclip or Multica setup here. The neighbouring prototype is `long-agent`: one agent, one job, many short sessions. That is the "leave it running for hours" problem, which is different from a team of agents sharing a board. The useful habit is the same in both: the task, the plan, and the progress live in files, so a fresh session can continue without the old chat.

## 3. RAG: how do you find the right page in a wall of documents?

**The problem.** A law firm has more documents than one repository. Retrieval has to cut them into pieces, index those pieces, and search in a way you can measure. The interesting choices are where you cut, whether you search by meaning or by keyword, and how you tell that one index is better than another on your own questions.

**In this repo.**

1. `md-chunker` cuts a sample lease three ways, then builds a tiny index and runs meaning search, keyword search, and a merge of the two.
2. `hf-embed` does the meaning step with a real local model. "Who fixes the roof?" lands on the landlord's structural-repair clause, even though the question and the clause share few words.
3. `secure-rag` is the legal constraint on top of retrieval. Two clients are on opposite sides of one dispute. The search runs as the person asking. Text they could not already open never enters the prompt. An eval fails if it does.

**What a firm system adds.** Permissions synced from the document store, filters inside the vector database, and a test set of real questions with known good clauses. The keyword scorer here is a stand-in, so you can see where the access check happens.

## 4. Agent-first work: the person writes the spec, the agent does the task

**The problem.** Every time a person steps into the middle of a task, the context they were holding gets dropped. The shift is: write a ticket that says what done looks like, let an agent run it from start to finish, and have a person check the result.

**In this repo.** `spec-gate` is the bouncer in front of that agent. A spec needs a goal, context, inputs, constraints, out-of-scope items, and concrete acceptance checks. Missing fields are rejected. Vague lines like "make it good" are sent back with a question. After a run you record success or rework, so you can see whether the checks were strict enough.

`specs/` holds two real tickets in that shape, for a product called Team Cheat Sheet: a self-test that generates questions from a skill card, and a gap finder that asks the author what the card is missing. They are the kind of spec you would hand an agent. No agent runs them here.

## Sandboxes and long jobs

These two came up as the conditions for letting an agent spend time and money.

**Sandbox.** `mini-sandbox` is one config file run by [Anthropic's sandbox-runtime](https://github.com/anthropics/sandbox-runtime). On Linux that is bubblewrap plus a filtering proxy: writes stay in the workspace, secret paths are hidden, and network calls stay on the domain list, including calls a shell starts. The runner adds the three limits the runtime does not cover: which environment variables are visible, a time cap, and a memory cap.

**Long jobs.** `long-agent` is the skeleton for an overnight run. A plan file lists the milestones. A progress file is the handover notes. Hooks run the tests after each edit and refuse to let the agent stop while tests fail. A fresh session starts for each milestone, so the context window does not fill up with the whole history. It needs Claude Code, and that full loop has not been run in this environment.

## Run them

Node 22.17 or newer. This runs the TypeScript directly. There is no compile step.

```bash
npm install
npm run demos
```

`npm run demos` runs every folder below except the overnight Claude loop, and prints which command is running and what you should see. That tour stays offline. One folder at a time: `npm run jury`, `npm run chunker`, `npm run embed`, `npm run secure-rag`, `npm run spec-gate`, `npm run sandbox`, `npm run long-agent`. `npm run typecheck` checks the types.

Keys live in `.env` at the repo root. That file is not committed. A direct run of a demo reads it. `npm run jury:live` asks the real judges. With `OPENAI_API_KEY` in `.env`, `md-chunker` uses OpenAI embeddings instead of the toy ones. With `ANTHROPIC_API_KEY` in `.env`, `spec-gate` asks Claude to review the spec.

Only `hf-embed` needs its own `npm install`, because the model download is large. The sandbox demo also needs `bubblewrap`, `socat`, and `ripgrep` on Linux (`apt-get install bubblewrap socat ripgrep` on Debian or Ubuntu). On macOS the same runtime uses Seatbelt, which is already on the machine. Commands in the table are run from inside that folder. You can also run a file directly:

```bash
node --experimental-strip-types path/to/file.ts
```

| Folder         | Topic                                                            | Start with                                                       |
| -------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `llm-jury`     | Evals: a jury of judges, with a reliability weight per judge     | `node --experimental-strip-types jury.ts example.json --mock`    |
| `md-chunker`   | RAG: chunking, indexing, dense / keyword / hybrid search         | `node --experimental-strip-types chunk.ts contract.md`           |
| `hf-embed`     | RAG: local embeddings (all-MiniLM-L6-v2)                         | `npm install && node --experimental-strip-types embed.ts`        |
| `secure-rag`   | RAG plus access control: ethical walls, audit log, access eval   | `node --experimental-strip-types demo.ts`                        |
| `spec-gate`    | Agent-first: reject a bad spec before an agent runs              | `node --experimental-strip-types gate.ts check specs/vague.json` |
| `mini-sandbox` | Sandbox: OS filesystem and network, plus env, time, memory       | `node --experimental-strip-types sandbox.ts agent-demo.ts`       |
| `long-agent`   | Long jobs: plan, progress file, hooks, one session per milestone | `./run-overnight.sh` (needs Claude Code)                         |
| `specs/`       | Two example tickets an agent could execute                       | read in any editor                                               |
