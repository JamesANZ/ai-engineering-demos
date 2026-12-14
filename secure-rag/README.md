# secure-rag

A learning demo for one interview question: _"We have lots of sensitive information, some available to certain people and not others. How do you use it with AI without revealing it to the wrong people?"_ Node 22.17+, no dependencies. Read `acl.ts` for the rules, `rag.ts` for where they are applied, and `eval.ts` for the proof. NatSpec on each function says what the check is for and why that order matters.

## The idea in plain English

**Never rely on the model to keep a secret.** If restricted text reaches the prompt, one clever question can leak it. So access is enforced _before_ the model sees anything: the AI only ever sees what the person asking could already open.

Roles are the start. The full answer adds:

1. **Filter at retrieval.** Each document carries its access rules. Search filters by the asking user's permissions first, then ranks.
2. **Attributes, not just roles.** Matter staffing, clearance level and **ethical walls** (deny rules that always win).
3. **Run as the user.** Retrieval takes the asking user's identity, never an all-seeing service account.
4. **Derived outputs inherit permissions.** A summary built from two documents is readable only by someone who can read both.
5. **Audit everything.** Every retrieval is logged: who asked, what they asked and which documents came back.
6. **Prove it with evals.** Probe questions are run as every user, and the eval fails if anyone receives a document they can't open.

## Spec

|               |                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Data**      | `data.ts`: 5 made-up documents across two clients on opposite sides of a dispute, and 4 users with different matters, clearance and ethical walls |
| **Rules**     | `acl.ts`: `canAccess(user, doc)` checks walls first, then staffing, then clearance. `canAccessDerived` requires access to every source            |
| **Retrieval** | `rag.ts`: `naiveRetrieve` (search everything, then ask the model to behave) vs `secureRetrieve` (filter first, then rank, then audit)             |
| **Outputs**   | Terminal walkthrough, `audit-log.jsonl`, and an eval exit code (0 = pass)                                                                         |

## Try it

```bash
node --experimental-strip-types demo.ts
node --experimental-strip-types eval.ts
node --experimental-strip-types eval.ts --naive
```

What you'll see: with naive retrieval, Lena (acting for Coastline) gets Harbor Foods' settlement limit in her prompt, across an ethical wall. With secure retrieval she only gets her own matter's documents, and the intern only gets the public firm guide.

## What a real system adds

- **Sync permissions from the source** (document management system, SharePoint) so revoking access there revokes it in the AI.
- **Pre-filter inside the vector database** with metadata filters, so restricted chunks are never even scored.
- **Close side doors:** per-user chat memory and caches, no fine-tuning on restricted data, protected logs and eval sets, and a sandbox against prompt injection trying to send data out.
- **Minimise data:** mask personal details the task doesn't need, and use zero-retention or private deployments for the most sensitive matters.

## Limits

Keyword search stands in for real retrieval, and the users and documents are hard-coded. The point is where the check happens, not the search quality.
