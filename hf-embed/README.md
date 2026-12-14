# hf-embed

A learning demo of **embeddings** using a free, open-source Hugging Face model that runs on your own machine. You don't need an API key. The source is `embed.ts`. NatSpec on each function says what the step is for (`@notice`) and how the vector is produced (`@dev`).

## The idea in plain English

An embedding model reads a piece of text and gives back a list of numbers: its "coordinates" in a meaning space. Texts that mean similar things get similar coordinates, even when they share no words. So "What happens if I'm behind on payments?" should land next to the clause about interest on late rent.

**How such models are made:** you start from a language model that has read lots of text, then train it on millions of pairs that belong together (question and answer, title and article). Training pulls matching pairs together and pushes unrelated text apart. This is called contrastive learning.

## Spec

|              |                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| **Model**    | `Xenova/all-MiniLM-L6-v2`. It's small (~23 MB download, cached after first run) and produces 384 numbers per text |
| **Library**  | `@huggingface/transformers` (transformers.js)                                                                     |
| **Input**    | Five built-in lease clauses, plus three sample questions or your own question                                     |
| **Output**   | Each question's two closest clauses, with a similarity score (closer to 1 = more similar)                         |
| **Requires** | Node 22.17+, internet for the first run only                                                                      |

## Try it

```bash
npm install
node --experimental-strip-types embed.ts
node --experimental-strip-types embed.ts "Can I paint the walls?"
```

## How it works

1. Load the model (it downloads once, then works offline).
2. Turn every clause and question into a vector (averaged and normalised so they can be compared).
3. For each question, score every clause by **cosine similarity**, meaning how much the two vectors point the same way, and show the top two.

## Picking a model for real use

Start from the MTEB leaderboard on Hugging Face as a shortlist. Weigh size against speed, maximum input length, and languages. Then test the top few **on your own documents and questions**, because leaderboard rank doesn't guarantee it fits your data.

## Limits

- all-MiniLM-L6-v2 is general-purpose and small. Legal work would usually test larger or legal-tuned models on the firm's own questions.
- The first run needs to reach Hugging Face to download the model. After that, the cache is enough.
