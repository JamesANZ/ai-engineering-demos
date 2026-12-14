# md-chunker

A learning demo of the first half of **RAG**: cutting documents into pieces (chunking), then indexing and searching them. It uses a sample lease and has no dependencies (Node 22.17+). Each script's NatSpec says what that way of cutting or searching is for, and what it cannot see.

## The idea in plain English

Think of a library. **Chunking** cuts each book into index cards, one per clause. **Indexing** files each card two ways: by _meaning_ (cards about similar ideas sit together) and by _keyword_ (like the index at the back of a book). **Search** checks both and combines them.

## The three scripts

### 1. `chunk.ts`: three ways to cut a document

```bash
node --experimental-strip-types chunk.ts contract.md
node --experimental-strip-types chunk.ts contract.md --query "who pays for repairs to the roof"
```

- **Fixed size:** cuts every 300 characters. It's simple but splits clauses in half.
- **By clause:** one chunk per numbered clause. Each chunk is clean but loses its surroundings.
- **Parent-child ("small to big"):** it searches small clause chunks, then hands the AI the whole section the clause sits in, so the answer has context.

### 2. `regex-split.ts`: finding clause boundaries without fixed lengths

```bash
node --experimental-strip-types regex-split.ts messy.txt --max 200
```

Legal text is regular, so patterns find where clauses start: headings, numbering like `2.1`, worded labels like `Clause 7:`, and sub-clauses like `(a)`. A clause runs until the next one starts. Messy text gets line breaks added first. If a clause is too long, it is split at its sub-clauses, and each piece keeps the clause's opening sentence.

### 3. `rag-index.ts`: embedding, indexing and search

```bash
node --experimental-strip-types rag-index.ts build contract.md
node --experimental-strip-types rag-index.ts search "who fixes the roof"
```

- **Embed:** each clause becomes a list of numbers (a vector).
- **Index:** it saves the vectors (the meaning index) and a word-to-clause table (the keyword index) to `index.json`.
- **Search:** it runs dense (meaning), keyword, and hybrid search, which merges the two by rank.

## Limits (it's a concept demo)

- The default embedding is a toy that matches spellings, not meaning. An `OPENAI_API_KEY` in the repo root `.env` switches the build and the search to a real embedding model. See `hf-embed` for a free local one. Rebuild the index when you switch.
- Searching checks every vector one by one. Real vector databases use structures like HNSW to scale to millions.
- The regexes cover common numbering styles only. Scanned or unusual documents need a layout parser or an LLM pass.
- If you change the embedding model, rebuild the index, because vectors from different models can't be compared.
