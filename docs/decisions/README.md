# Architecture Decision Records

Clarity's non-obvious choices are recorded here. Each record captures **what was decided, why, what it cost, and what was rejected** — so a future contributor (or the author six months later) does not have to reverse-engineer intent from code.

The series follows [Michael Nygard's ADR format](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions): a small immutable record with four sections — **Context, Decision, Consequences, Alternatives considered**. ADRs are append-only: when a decision changes, a new ADR is added that supersedes the old one. The original is never edited.

> **Precursor reading.** [`00-upgrade-plan.md`](./00-upgrade-plan.md) predates the ADR series. It captures the full reasoning trail behind the pivot from demo to product — the three paths considered (depth / platform / vertical), the tiered feature ranking, and the build order. It is longer and less structured than an ADR on purpose; treat it as the origin document that the numbered ADRs later formalised.

---

## At a glance

| #  | Decision                              | Status   | Impact | Reversibility | One-line reason |
|----|---------------------------------------|----------|--------|---------------|-----------------|
| 01 | Local-first with cloud-on-demand share | Accepted | High   | Hard          | IndexedDB is source of truth; Neon holds only shared decodes. |
| 02 | Client-side PDF parsing               | Accepted | High   | Medium        | Vercel's 4.5 MB body + ~500 MB memory ceiling kill server-side parse. |
| 03 | SSE over WebSockets                   | Accepted | Medium | Easy          | One-way streaming is all we need; SSE survives CDNs and cold starts. |
| 04 | Revocable hashed share tokens         | Accepted | Medium | Medium        | Plaintext token shown once, SHA-256 stored — revoke without accounts. |
| 05 | Monochrome identity pivot             | Accepted | Low    | Easy          | Charcoal + amber fought the reading surface; monochrome won. |

*Impact = blast radius if reversed. Reversibility = cost of reversing. Both are honest estimates, not formal scores.*

---

## 0001 · Local-first with cloud-on-demand share

**`Accepted`** · 2026-10-02 · Impact: **High** · Reversibility: **Hard**

> **The browser is the source of truth. Neon holds only shared decodes, and only because a link must be reachable from another device.**

The default path never touches a server beyond the Gemini call: files parse locally, decodes save to IndexedDB, the library is searchable offline. One optional action — Share — writes a single row to Neon and returns a revocable link. No accounts, no sync, no server copy of the library.

Reversing this means building the full Path B infrastructure: auth, sessions, per-user storage, a privacy surface, and a support burden. That is 5–10× the work and proves nothing about the kernel.

→ [Read the full ADR](./0001-local-first-with-cloud-share.md)

## 0002 · Client-side PDF parsing

**`Accepted`** · 2026-10-04 · Impact: **High** · Reversibility: **Medium**

> **`pdfjs-dist` runs in the browser, not on Vercel. File bytes never reach a server.**

Three independent walls make server-side parsing impossible on Vercel's free tier: 4.5 MB request body limit, ~500 MB memory ceiling during parse, and CPU-bound parsing that competes with the streaming decode for the same function budget. Option B — client parsing — solves all three and matches the local-first architecture exactly. The tradeoff is a 1–2 MB one-time JS download and a 20 MB honest size ceiling.

→ [Read the full ADR](./0002-client-side-pdf-parsing.md)

## 0003 · SSE over WebSockets

**`Accepted`** · 2026-10-05 · Impact: **Medium** · Reversibility: **Easy**

> **Tokens stream over Server-Sent Events through a `ReadableStream`. No WebSocket upgrade, no connection state.**

The decode only flows one direction — server to browser — so bidirectional WebSockets pay for capability the app never uses. SSE works through the Vercel CDN without special headers, survives serverless cold starts, and is trivially debuggable with `curl`. The response uses `X-Accel-Buffering: no` to defeat proxy buffering that would otherwise delay tokens by seconds.

→ [Read the full ADR](./0003-sse-not-websockets.md)

## 0004 · Revocable hashed share tokens

**`Accepted`** · 2026-10-10 · Impact: **Medium** · Reversibility: **Medium**

> **Each share carries a 32-character `nanoid` shown once to the user. The server stores only its SHA-256 hash. Revocation is a `DELETE`, not a flag.**

A user who loses the token loses the ability to revoke — and that is the correct tradeoff. If the database is compromised, the attacker gains the ability to *delete* shares, not to *read* them from outside the API. Revocation deletes the row; there are no tombstones, no `revoked_at` column, no soft-delete bookkeeping. A second attempt to revoke returns `404`, which the client treats as success.

→ [Read the full ADR](./0004-revocable-hashed-share-tokens.md)

## 0005 · Monochrome identity pivot

**`Accepted`** · 2026-10-20 · Impact: **Low** · Reversibility: **Easy**

> **The shipped identity is monochrome (black-hole dark, paper-white light) with no accent color. The charcoal + amber direction in `docs/planning/prd.md` was abandoned after running the design against real content.**

Charcoal and amber read beautifully in mockups and turned noisy on the page — the amber competed with citation chips, stale badges, and the signature decode line for the same visual slot. Removing color forced the hierarchy into typography and spacing, which is a stronger foundation for a reading app. The change lives entirely in `app/globals.css` and `lib/tokens.ts`; reversing it is a token swap, not a rewrite.

→ [Read the full ADR](./0005-monochrome-identity-pivot.md)

---

## How the decisions relate

```
00-upgrade-plan.md   ── the reasoning trail before the ADR series existed
            │
            ▼
       ╔════════════════════════════════════════════════╗
       ║ 0001  Local-first with cloud-on-demand share   ║  ← root decision
       ╚════════════════════════════════════════════════╝
            │            │            │
            │            │            └─────▶ 0004  Revocable hashed share tokens
            │            └──────────────────▶ 0003  SSE over WebSockets
            └───────────────────────────────▶ 0002  Client-side PDF parsing

       0005  Monochrome identity pivot  ── independent · aesthetic
```

`0001` is the root: every other decision is either a downstream consequence of local-first (0002, 0003, 0004 all assume no server state) or a completely separate lane (0005, which is about visual identity, not architecture).

---

## Where to start

| If you are…              | Read                          | Because |
|--------------------------|-------------------------------|---------|
| New to the project       | 0001 → 0002 → 0003 → 0004 → 0005 | This is the narrative arc of the build. |
| Curious about privacy    | 0001 + 0004                   | The pair that defines the local-first boundary and its only exception. |
| Curious about the design | 0005                          | The one ADR about a visual decision, and why the docs disagree with the code. |
| Reviewing the repo       | This index + 0001             | If 0001 holds up, the rest follow. |

---

## Adding a new ADR

1. Copy the template from any existing ADR — the four sections are the contract.
2. Name it `NNNN-short-kebab-title.md`, where `NNNN` is the next free number.
3. Add one row to the *At a glance* table above.
4. If the new ADR supersedes an older one, mark the older one `Superseded by NNNN` in its header and in the table.
5. Update the relationship map only if the new decision changes the dependency structure — not every ADR needs a new edge.

ADRs are **append-only**. Never edit an accepted decision to reflect new thinking; write a new ADR and let the old one stand as evidence of what was known at the time.