# llm-jury

A minimal LLM-as-a-judge jury in TypeScript. It is inspired by BT-sigma (arXiv 2602.16610). This is not the authors' code. Start with `jury.ts` (the loop), then `judges.ts` (who is asked), then `btsigma.ts` (how the verdicts become one ranking). The input file is checked with zod, installed from the repo root. NatSpec on each function separates the job (`@notice`) from the maths (`@dev`). Node 22.17+.

- Every pair of candidates is judged by every judge **in both orders**, and the two verdicts are averaged to cancel position bias.
- One Bradley-Terry model is fitted across all verdicts, with a **discriminator per judge**, so reliable judges count for more. No human labels are needed.
- A plain averaging baseline is printed alongside for comparison.

## Run

```bash
node --experimental-strip-types jury.ts example.json --mock
node --experimental-strip-types jury.ts example.json --out results.json
```

The live command reads `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, and `GEMINI_API_KEY` from the repo root `.env`. From the repo root, `npm run jury:live` is the same run without writing `results.json`.

Optional env:

- `JUDGES="anthropic:claude-sonnet-5-5,openai:gpt-4.1,gemini:gemini-2.5-flash"` picks the judges and models. If unset, the jury uses every provider that has a key.
- `OPENAI_BASE_URL` points the openai adapter at any OpenAI-compatible API (OpenRouter, vLLM, and so on).
- `CONCURRENCY=4` sets how many pairs run in parallel.

## Input format

`{ "prompt": "...", "rubric": "...", "candidates": [{ "id": "...", "text": "..." }] }`

## Caveats

- Cost grows with the square of the candidate count: candidates × (candidates − 1) × judges calls. Keep the set small, or sample pairs.
- Judges give a stated probability, not token logprobs as in the paper.
- A judge's discriminator measures agreement with the jury's consensus. If most judges share a bias, the consensus inherits it, so spot-check against a few human labels.
