# Architecture

Clarity turns dense text into a structured mental model for a chosen audience, streams the result into four cards and an interactive concept graph, stores every decode in the browser, and lets the user publish one decode as a revocable link.

This document is the technical deep dive. It is written for someone reading the code â€” a reviewer, a future maintainer, or the author six months from now â€” and it assumes the README has been skimmed and the ADRs are available. It covers the shape of the system end to end: the three planes, the decode pipeline, the streaming protocol, the state machine, the data model, the prompt architecture, the security model, the recovery behaviour, and what was deliberately left out.

- For *what the product is*, see [`README.md`](./README.md).
- For *why the major decisions were made*, see [`docs/decisions/`](./docs/decisions/README.md).
- For *the original plan*, see [`docs/planning/`](./docs/planning/).

---

## Contents

- [Architecture](#architecture)
  - [Contents](#contents)
  - [1. The three planes](#1-the-three-planes)
    - [Browser plane](#browser-plane)
    - [Next.js route handler plane](#nextjs-route-handler-plane)
    - [Cloud plane](#cloud-plane)
  - [2. The decode pipeline](#2-the-decode-pipeline)
  - [3. The SSE protocol](#3-the-sse-protocol)
    - [Event set](#event-set)
    - [Wire format](#wire-format)
    - [Response headers](#response-headers)
    - [Client-side batching](#client-side-batching)
  - [4. The card state machine](#4-the-card-state-machine)
  - [5. The data model](#5-the-data-model)
    - [Browser (source of truth)](#browser-source-of-truth)
    - [Cloud (share-only)](#cloud-share-only)
    - [The bridge](#the-bridge)
  - [6. The prompt architecture](#6-the-prompt-architecture)
    - [Paragraph numbering](#paragraph-numbering)
    - [The three audience contracts](#the-three-audience-contracts)
    - [Format ceilings](#format-ceilings)
    - [The citation contract](#the-citation-contract)
    - [Graph extraction](#graph-extraction)
  - [7. The security model](#7-the-security-model)
    - [The API key](#the-api-key)
    - [The URL fetch route](#the-url-fetch-route)
    - [The share database](#the-share-database)
    - [The local-first boundary](#the-local-first-boundary)
  - [8. Recovery and failure modes](#8-recovery-and-failure-modes)
  - [9. Tradeoffs and what is deferred](#9-tradeoffs-and-what-is-deferred)
  - [10. Where everything lives](#10-where-everything-lives)
  - [Further reading](#further-reading)

---

## 1. The three planes

Clarity is split across three execution contexts with strictly drawn boundaries. Every arrow between them is a network boundary except one (IndexedDB writes stay on the client). The diagram below shows every boundary at once.

![System Overview â€” three planes and every cross-plane arrow](./docs/diagrams/system-overview.svg)

### Browser plane

Runs React 19 inside the Next.js App Router. Owns all interactive state, all visual state, and all local persistence.

- **Zustand store** (`lib/store.ts`) holds the current source text, audience, four section results, per-card states, per-section errors, the concept graph, the decode flag, the stale flag, the global error, the current decode id, and the overlay flags. It is the single source of truth for the UI.
- **SSE parser** (`lib/use-decode-stream.ts`) consumes the stream from `/api/decode` and dispatches events into the store. It batches token appends with `requestAnimationFrame` so React is not forced to re-render on every token.
- **Dexie/IndexedDB** (`lib/local-store.ts`) is the source of truth for the user's library. Every completed decode is written here. It also holds the session identity used for the share limit.
- **`localStorage`** holds four small keys: `clarity.session.id` (nanoid(16) â€” share identity), `clarity.rate-budget.v1` (`{ windowStart, count }`), `clarity-theme` (`system | light | dark`), and `clarity.library.view` (`grid | list`).
- **PDF.js worker** (`components/decode/source-composer.tsx`) parses PDFs on the client, in a Web Worker, never touching the network.

Every file in this plane is a client module. None of them import anything from `lib/share-store.ts` or from the server-only side of `app/api/`.

### Next.js route handler plane

Runs on Vercel in the Node runtime. Exists for exactly five reasons â€” operations the browser cannot do safely or legally.

| Route | Purpose | Network out? |
|---|---|---|
| `POST /api/decode` | Stream 4 sections + graph from Gemini | Gemini |
| `POST /api/retry-section` | Regenerate one section | Gemini |
| `POST /api/fetch-url` | Fetch and extract readable text from public HTML | The target URL |
| `POST /api/share` Â· `HEAD /api/share` | Create / count shared decodes | Neon |
| `POST /api/share/[id]/revoke` | Delete a shared decode with its token | Neon |

Route handler rules, enforced by convention and by file layout:

- **No secret is ever sent to the client.** `GEMINI_API_KEY` and `DATABASE_URL` are read from `process.env` and never appear in a response.
- **Every request is Zod-validated before any work begins** (`lib/validation.ts`). Invalid bodies return `400 application/json` before a model call or a database write is attempted.
- **Every error is sanitised.** Provider stack traces are logged server-side; the client sees calm, generic messages (`"This section couldn't be generated. The connection may have dropped."`). No Gemini payloads, no Postgres errors, no Neon connection strings.
- **`maxDuration = 300`** on the two streaming routes (Vercel Fluid Compute). `runtime = "nodejs"`, `dynamic = "force-dynamic"`.

### Cloud plane

Two external services, both on free tiers, both optional from the user's point of view.

- **Gemini** (via `@ai-sdk/google` on top of the Vercel AI SDK) provides `streamText` for the four sections and `generateObject` for the concept graph. The model name comes from `GEMINI_MODEL`; the API key from `GEMINI_API_KEY` or `GOOGLE_API_KEY`. `lib/ai.ts` caches the provider instance per process.
- **Neon Postgres** (via `@neondatabase/serverless`) holds one row per shared decode. If `DATABASE_URL` is absent, `lib/share-store.ts` throws, the share routes return `503`, and the share UI is hidden. Everything else keeps working.

There is no auth provider, no analytics, no error tracking, no payment processor, and no CDN beyond Vercel's built-in edge network. This is by design â€” see [`0001`](./docs/decisions/0001-local-first-with-cloud-share.md).

---

## 2. The decode pipeline

One click on the Decode button triggers a sequence that touches all three planes. The diagram below is the full sequence with every transition labeled.

![Decode sequence â€” user click through IndexedDB persistence](./docs/diagrams/decode-sequence.svg)

The pipeline, step by step:

1. **User clicks Decode.** `components/decode/status-bar.tsx` calls `onDecode()`, which is `app/decode/page.tsx`'s `handleDecode`, which calls `useDecodeStream().runDecode`.
2. **Client-side guards.** `runDecode` checks three things in order: text is non-empty, a decode is not already in flight, and the rate budget is not exhausted. Failure at any of these returns early with a typed reason (`empty-text`, `already-decoding`, `rate-limited`). The user sees the reason as an inline error; no network call is made.
3. **Budget increment + store reset.** `incrementRateBudget()` writes to `localStorage`. `store.startDecode()` clears all previous results, sets every card to `empty`, clears errors and graph, sets `isDecoding: true`, `isStale: false`, `globalError: null`, `currentDecodeId: null`. The UI immediately renders skeletons because cards in the `empty` state show skeletons until content arrives.
4. **`POST /api/decode`** with `{ text, audience }` in JSON.
5. **Server-side validation.** `decodeRequestSchema.safeParse(body)` in `app/api/decode/route.ts`. Also checks `text.length > MAX_SOURCE_CHARS` (60,000) before parsing so the specific "too long" message can be returned. Any failure returns `400 application/json`; the client's `runDecode` reads the `error` field and puts it in `globalError`.
6. **Model setup.** `getGeminiModel()` in `lib/ai.ts` reads env, throws if either key is missing. The route catches the throw, emits `global-error`, closes the stream. No further work is attempted.
7. **The section loop.** Four sections streamed sequentially, never in parallel â€” `tldr â†’ analogy â†’ jargon â†’ takeaway`. For each section:
   - Emit `section-start` with the section name.
   - Call `streamText` with a system prompt from `buildSectionPrompt(audience, section, text)` and a constant user prompt (`"Decode the source-grounded section now."`).
   - Iterate `result.textStream`, emitting one `token` event per delta.
   - On completion, emit `section-complete`.
   - On throw, emit `section-error` with the calm generic message and continue to the next section.
8. **Graph generation.** After all four sections, `generateObject` with `graphSchema` and `buildGraphPrompt(text)`. On success, emit `graph` with `{ nodes, edges }`. On throw, emit `graph-error`. Either way the four completed sections stay on screen.
9. **Done.** Emit `done`, close the stream.
10. **Client consumes events.** `readSse` in `lib/use-decode-stream.ts` parses each SSE block, dispatches to the store: `token` â†’ `bufferToken(section, text)`, `section-complete` â†’ `flushNow()` then `store.completeSection(section)`, `section-error` â†’ `flushNow()` then `store.failSection(section, message)`, `graph` â†’ `flushNow()` then `store.setGraph(graph)`, `graph-error` â†’ `flushNow()` then `store.failGraph(message)`, `global-error` â†’ `flushNow()` then `store.failDecode(message)` and early return, `done` â†’ `flushNow()` then `store.finishDecode()`.
11. **Persist.** After the loop ends successfully, `persistDecode` calls `createLocalDecode` in `lib/local-store.ts`, which writes to Dexie and returns the created entry with its `nanoid(16)` id. The id is stored via `store.setCurrentDecodeId(savedId)`.
12. **Navigate.** `handleDecode` in `app/decode/page.tsx` sees `result.ok` with a valid `id` and calls `router.push(/r/${id})`, moving to the reading view.

If the client-side stream throws (network, parse error, unexpected shape), the catch block emits no server event but writes `globalError = "The decoder is unavailable."` to the store and returns `{ ok: false, reason: "network-error" }`. Completed cards are preserved â€” the store is never cleared on failure.

---

## 3. The SSE protocol

The server sends SSE events, the client parses them. The protocol is the contract between the two, and it is small enough to memorise.

### Event set

| Event | Payload | Sent when |
|---|---|---|
| `section-start` | `{ section: DecodeSection }` | Before the first token of a section |
| `token` | `{ section: DecodeSection, text: string }` | For each token delta |
| `section-complete` | `{ section: DecodeSection }` | After the last token of a section |
| `section-error` | `{ section: DecodeSection, message: string }` | When a section's stream throws |
| `graph` | `{ nodes: ConceptNode[], edges: ConceptEdge[] }` | After all four sections complete |
| `graph-error` | `{ message: string }` | When graph generation throws |
| `global-error` | `{ message: string }` | When the model cannot be initialised, or the outer stream throws |
| `done` | `{}` | Once, at the very end |

Every payload is JSON. Every event is terminated by a blank line, per the SSE spec.

### Wire format

```
event: section-start
data: {"section":"tldr"}

event: token
data: {"section":"tldr","text":"ReAct is"}

event: token
data: {"section":"tldr","text":" a prompting"}

event: section-complete
data: {"section":"tldr"}

event: graph
data: {"nodes":[...],"edges":[...]}

event: done
data: {}
```

### Response headers

```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

The `X-Accel-Buffering: no` header is the one that matters. Vercel sits behind an Nginx-style edge; without it, the CDN buffers the response into multi-second chunks and the "streaming" effect is lost. See [`0003`](./docs/decisions/0003-sse-not-websockets.md) for the full reasoning.

### Client-side batching

The client does not call `store.appendToken` on every `token` event. `bufferToken(section, text)` accumulates into a per-section buffer (`buffersRef.current[section] += text`) and schedules one flush per animation frame. The flush calls `store.appendTokens(buffers)` with all buffered text at once. This is the difference between a smooth type-in effect and a stuttering one â€” at 30+ tokens per second, per-event `setState` calls would overwhelm React's scheduler.

If `document.hidden` is true (tab is backgrounded), the flush falls back to `setTimeout(â€¦, 32)` because `requestAnimationFrame` is throttled in background tabs.

---

## 4. The card state machine

Each of the four result cards moves through five states. The transitions are driven entirely by explicit store actions â€” nothing is inferred from the rendered output.

![Card lifecycle â€” five states, six transitions](./docs/diagrams/state-machine.svg)

| State | Meaning | Rendered as |
|---|---|---|
| `empty` | Pre-decode, or cleared | Skeleton (breathing placeholder) |
| `skeleton` | Implicit display state â€” store is still `empty` | Skeleton |
| `streaming` | Tokens have started arriving but the section is not done | Content + pulsing caret + reserved height |
| `complete` | `section-complete` received | Full content, no reserved height, citations active |
| `error` | `section-error` received | Recovery card with `Retry this section` and (if any sibling is complete) `Retry full decode` |

The store field is `cardStates: Record<DecodeSection, CardState>` in `lib/store.ts`. The actions that mutate it:

- `startDecode()` â†’ all four cards to `empty`, clears errors and graph.
- `appendTokens(batch)` â†’ all sections in the batch to `streaming`.
- `completeSection(section)` â†’ `complete`, and removes any stale error for that section.
- `failSection(section, message)` â†’ `error` + records the message.
- `retrySection(section)` â†’ empties the section text, moves it back to `streaming`, clears its error, sets `isDecoding: true`.
- `resetResults()` â†’ all four cards back to `empty`, everything cleared.
- `loadDecode(payload)` â†’ all four cards set to `complete` and populated from the loaded decode.

Because the store is the only source of truth, a mid-stream `section-error` on `jargon` leaves `tldr` and `analogy` in `complete`, `jargon` in `error`, and `takeaway` in `empty`. The user sees two finished cards, one retry card, and one skeleton â€” never a flash of empty.

A subtle but important point: `skeleton` is **not** a persisted state. It is a display state. A card is in `empty` or `streaming` and renders a skeleton when its current text length is zero. This means a page reload during a decode leaves cards in `empty` (loading never completed), and there is no inconsistent "stuck in skeleton" state to recover from.

---

## 5. The data model

Two persistence layers, one bridge between them.

![Data model â€” IndexedDB and Neon, one arrow](./docs/diagrams/data-model.svg)

### Browser (source of truth)

`lib/local-store.ts`, Dexie database `clarity`, table `decodes`, indexes `id (PK)`, `createdAt`, `title`.

```ts
type LocalDecode = {
  id: string;              // nanoid(16)
  createdAt: number;       // epoch ms
  title: string;           // first 60 chars of source, editable
  text: string;            // â‰¤ 60,000 chars
  audience: Audience;      // "Student" | "Executive" | "Developer (Non-ML)"
  sections: Sections;      // { tldr, analogy, jargon, takeaway }
  graph: ConceptGraph | null;
  share: { id: string; url: string; deleteToken: string } | null;
};
```

`localStorage` holds four keys, all small and non-sensitive:

- `clarity.session.id` â€” `nanoid(16)` used for the share limit. Never displayed, never exported.
- `clarity.rate-budget.v1` â€” `{ windowStart: number, count: number }`, rolls forward on every read when the window has expired.
- `clarity-theme` â€” set by `next-themes` (`system | light | dark`).
- `clarity.library.view` â€” `grid | list`, restores the library view across visits.

### Cloud (share-only)

`lib/share-store.ts`, Neon Postgres, table `shared_decodes`, index `shared_decodes_identity_idx` on `identity`.

```sql
CREATE TABLE shared_decodes (
  id                 TEXT PRIMARY KEY,              -- 8-char base32
  identity           TEXT NOT NULL,                 -- browser nanoid(16)
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload            JSONB NOT NULL,                -- full decode
  delete_token_hash  TEXT NOT NULL,                 -- sha256(deleteToken)
  views              INTEGER NOT NULL DEFAULT 0
);
```

`payload` holds the entire decode as JSON: `{ text, audience, sections, graph }`. The column is JSONB rather than typed columns for one reason â€” the shape of a decode is more likely to evolve (a fifth section, a new graph field) than the shape of the table, and a JSONB payload lets that evolution happen without a migration.

`delete_token_hash` holds `sha256(deleteToken)`. The plaintext token is returned to the client exactly once, at creation time, and never appears in a database read. See [`0004`](./docs/decisions/0004-revocable-hashed-share-tokens.md).

### The bridge

There is exactly one path from browser to cloud: the user clicks Share. The client sends one decode to `POST /api/share`; the server writes one row; the client stores the returned `{ id, url, deleteToken }` back onto its own `LocalDecode.share` field. Everything else stays on the device.

There is exactly one path from cloud to browser: a stranger opens `GET /s/[id]`. The server reads one row, renders read-only HTML, and increments `views`. Nothing is written to the visitor's browser.

---

## 6. The prompt architecture

Every section prompt is assembled from five blocks, in a fixed order, by `buildSectionPrompt` in `lib/prompts.ts`.

```
<role>        What the model is â€” one sentence
<audience>    Which contract applies â€” one of three
<source>      Paragraph-numbered, budget-capped, untrusted
<task>        Section instruction + format constraint
<constraints> Grounding, citation rule, injection defence, format ceilings
```

The blocks are concatenated with `\n` and sent as the `system` message. The `user` message is a single constant: `"Decode the source-grounded section now."` The source text is never in the user message â€” it is always inside the system prompt's `<source>` block, wrapped in an explicit untrusted-input boundary.

### Paragraph numbering

Before the source is inserted, `numberSourceParagraphs` splits on `/\n\s*\n/`, drops empties, and prefixes each block with `[P1]`, `[P2]`, and so on. The paragraph budget is capped at `MAX_PROMPT_SOURCE_CHARS = 48,000`. If paragraphs are dropped, the source block ends with a note telling the model to cite only the paragraphs shown.

The frontend mirrors this numbering exactly â€” `components/decode/source-bar.tsx` splits the source the same way and renders each paragraph with `id="src-p-N"`. When a citation chip for `[p3]` is clicked, the panel opens and `document.getElementById("src-p-3")` is scrolled into view with a 1.4-second highlight flash.

### The three audience contracts

Each contract is a paragraph, not a tone adjective. It states what the reader is assumed to know and what kind of explanation they need.

| Audience | Assumes | Prefers | Analogy source |
|---|---|---|---|
| **Student** | No domain background | What and why, before how | Everyday life |
| **Executive** | Business literacy, no technical depth | Consequence over mechanism | Business and management |
| **Developer (Non-ML)** | Software fluency, not ML fluency | Mechanism over metaphor | Systems and data structures |

The contract is in the system prompt, not in a UI filter. The same source with the same four sections produces structurally different explanations depending on which contract is applied.

### Format ceilings

Each section has a hard ceiling that prevents the model from drifting into essay mode:

| Section | Constraint |
|---|---|
| `tldr` | â‰¤ 25 words. One sentence. Start directly. No preamble. |
| `analogy` | 2â€“4 sentences. One analogy. From the reader's domain, not the source's. |
| `jargon` | 3â€“7 `term -> translation` pairs. No prose. No citations. Copy terms exactly. |
| `takeaway` | â‰¤ 20 words. One sentence. Start directly. No preamble. |

The ceilings matter more than they look. Without them, the model pads. With them, it commits to the section's actual job.

### The citation contract

`citationInstruction` is a single paragraph that tells the model:

- Append `[pN]` at the end of a sentence or clause when that claim traces to paragraph N.
- Use lowercase `p` â€” never `P`.
- Only cite a paragraph that directly supports the claim.
- If no single paragraph supports it, append nothing.
- Never explain the markers.

On the client side, `parseCitations` in `components/decode/result-cards.tsx` handles `[p1]`, `[p1, p2]`, and `[p1,p2]` with arbitrary whitespace. Multiple citations to the same section collapse into one chip with comma-separated labels. Clicking a chip scrolls to the first cited paragraph.

The interaction between the prompt rule and the parser is a partnership. The model is told the format; the parser tolerates small deviations (`p2, p5` vs `p2,p5`); the UI gives no feedback that a marker was parsed differently, so the reader never sees the seam.

### Graph extraction

`buildGraphPrompt` is separate from the section prompts and has a different discipline:

- Extract 4â€“12 central concepts. Prefer names that appear literally in the source.
- Do not include the artifact the source introduces as a node â€” a paper's proposed method is the *subject*, not a concept within it.
- Every edge references existing node IDs and carries a 1â€“3 word label.
- Direction goes from cause to effect, general to specific, or source to target.
- If the source has no meaningful relationships, return empty arrays.

The Zod schema `graphSchema` enforces the shape after the model responds: nodes capped at 24, edges at 36, every edge's `source` and `target` must exist in the nodes list (via `superRefine`). A malformed response fails the schema and emits `graph-error` â€” the four sections are never affected.

---

## 7. The security model

Three surfaces need protection: the Gemini API key, the URL fetch route, and the share database. Each is defended differently.

### The API key

`GEMINI_API_KEY` (or `GOOGLE_API_KEY`) lives only on the server. `lib/ai.ts` reads it from `process.env` and throws a clear error when it is missing. The client bundle never imports `lib/ai.ts` â€” it is imported only by `app/api/decode/route.ts`, `app/api/retry-section/route.ts`, and `tests/backend.test.ts`. `.env` is gitignored; `.env.example` contains names and placeholders only.

### The URL fetch route

`POST /api/fetch-url` accepts a URL and returns readable text. A naive implementation is a server-side request forgery (SSRF) vector â€” the route could be coerced into fetching `http://169.254.169.254/` (AWS metadata) or `http://10.0.0.1/` (internal network). `lib/safe-url.ts` defends on six fronts:

1. **Protocol allowlist.** Only `http:` and `https:`. No `file:`, no `ftp:`, no `data:`.
2. **Credential rejection.** URLs with `user:pass@host` are refused.
3. **DNS resolution before fetch.** `lookup(url.hostname, { all: true })` resolves all addresses. If any is private (IPv4 RFC1918 ranges, `127.0.0.0/8`, `169.254.0.0/16`, `100.64.0.0/10`, `198.18.0.0/15`; IPv6 loopback, `fc00::/7`, `fe80::/10`, and IPv4-mapped IPv6), the request is refused before a TCP connection is opened.
4. **Manual redirect handling.** `redirect: "manual"`. Each 3xx response is inspected, the target URL is re-validated against the DNS check, and only then is a new fetch issued. Redirect cap: 3.
5. **Response size cap.** 5 MB. Content-Length is checked first; the body reader also counts bytes and aborts mid-stream if the cap is exceeded.
6. **Timeout.** 10 seconds per request via `AbortController`.

The route also refuses non-HTML content types and requires an `Accept` header that signals HTML. The result is passed through `@mozilla/readability` (with `jsdom`) to extract article text, which strips scripts, ads, and navigation chrome.

### The share database

Every row is validated before insert: `shareRequestSchema` in `lib/validation.ts` enforces a 8â€“64 character identity matching `[A-Za-z0-9_-]+`, a non-empty `text` under `MAX_SOURCE_CHARS`, a valid `audience`, sections under `MAX_SECTION_CHARS`, and a graph matching `graphSchema.nullable()`. The database enforces one row per `id` (primary key, retried up to 3 times on collision) and stores only the SHA-256 hash of the delete token, never its plaintext.

Revocation is a `DELETE â€¦ WHERE id = $1 AND delete_token_hash = $2` â€” if the hash does not match, the row is not touched. `RETURNING id` distinguishes "deleted" from "nothing matched," and a follow-up `SELECT 1` on failure tells the route whether to return `403` (wrong token) or `404` (no such share).

### The local-first boundary

Everything in the browser is the user's. `lib/local-store.ts` is never imported by a server route. `lib/share-store.ts` is never imported by a client component. The two modules do not share a type beyond `LocalDecode`, `ShareMeta`, and `Decode`, which live in `lib/types.ts` â€” a file with no runtime dependencies.

This is the security property that matters most. The default path never sends the source text to a server. The only server calls are model streaming (which the user initiates by clicking Decode), URL extraction (which the user initiates by pasting a URL), and sharing (which the user initiates by clicking Share). Every one is explicit and every one is user-triggered.

---

## 8. Recovery and failure modes

The system fails at many points. The rules for handling each are below.

| Failure | Server behaviour | Client behaviour | Recovery path |
|---|---|---|---|
| Empty or invalid request body | Zod rejects, `400` with error string | Displays the message inline near the Decode button | Fix input, try again |
| Source text > 60,000 chars | Route checks length before Zod, `400` with the limit | Displays the message | Trim source |
| Gemini not configured | `global-error` event emitted, stream closes | `globalError` set, cards stay empty | Fix env, reload |
| Slow upstream | Skeletons render, button shows `Decodingâ€¦` | Source textarea dims, still editable | Wait, or wait for timeout |
| Provider stream breaks mid-section | `section-error` for that section only | Completed cards preserved, failed card becomes retry card | `Retry this section` |
| Second retry fails | `section-error` emitted again | Error card now offers `Retry full decode` | `Retry full decode` restarts from `startDecode` |
| Provider unavailable before any token | `global-error` | Single centered error state, source and audience preserved | `Try again` |
| Malformed model markers in a section | Treated as an empty/short response, no `section-error` unless the stream itself throws | Card renders whatever arrived | User can retry |
| Rate limit or quota exceeded by provider | Provider error caught, `section-error` (calm message) | Failed card offers retry | Try again later |
| Per-browser budget exhausted | No server call is made | Decode button disabled with reset time | Wait, or `Reset budget` in Settings |
| PDF too large (> 20 MB) | No server call | Inline error near file picker | Paste the relevant section instead |
| PDF has no extractable text (scanned) | No server call | Inline error explains OCR is not supported | Paste the text manually |
| Malformed graph JSON | `graphSchema.safeParse` fails, `graph-error` | Four cards still visible, `No concept relationships found` state under them | Retry section is unavailable for graph â€” a new decode retries graph |
| Share limit reached (10/browser) | `429`, error body | Share dialog shows the message | Revoke an existing share |
| Neon unavailable | Share routes throw, `503` | Error state in share dialog | Everything else still works |
| `DATABASE_URL` not set | Share routes return `503` | Share action hidden in the UI | Deploy with the env set |
| Malformed SSE from server | Client parser returns `null` for the block, skip | Silent â€” no visible failure unless `done` never arrives, then `network-error` | Retry decode |

Three principles underlie this table:

1. **Completed work is never discarded.** A failure in `jargon` never clears `tldr`, `analogy`, or `takeaway`. The store only clears results on `startDecode` and `resetResults`.
2. **The input is always preserved.** `store.text` and `store.audience` are never modified by error paths. The user can retry without re-pasting.
3. **The user sees calm language.** No provider payloads, no stack traces, no raw `Error.message` from an internal call. The route handler logs the real error; the client sees `"The decoder is unavailable."` and a `Try again` button.

---

## 9. Tradeoffs and what is deferred

Everything below was considered, argued, and decided against for this release. Each links to the ADR or planning document that records the reasoning.

| Deferred | Why | Where it would go |
|---|---|---|
| Accounts and cross-device sync | The local library has to prove people return to it before sync is worth building. If they do not open it twice, they will not open it from a second device either. | [`0001`](./docs/decisions/0001-local-first-with-cloud-share.md) |
| Server-side PDF parsing | Three platform walls (4.5 MB body, ~500 MB memory, CPU-bound time) make it not deployable on the free tier. | [`0002`](./docs/decisions/0002-client-side-pdf-parsing.md) |
| OCR for scanned PDFs | Digital PDFs prove the ingestion path. OCR adds a large dependency and a large edge-case surface. | [`docs/planning/scope.md > Explicitly Cut`](./docs/planning/scope.md) |
| Sentence-level citations | Paragraph-level carries most of the trust value at a fraction of the layout complexity. | [`docs/planning/scope.md > Later`](./docs/planning/scope.md) |
| WebSockets instead of SSE | The decode is one-way. WebSockets would add a stateful connection for capability the product does not use. | [`0003`](./docs/decisions/0003-sse-not-websockets.md) |
| Plaintext share tokens | A database read would become total compromise of every live share. | [`0004`](./docs/decisions/0004-revocable-hashed-share-tokens.md) |
| Soft-delete for revoked shares | Delete should match the user's mental model. No audit trail requirement exists. | [`0004`](./docs/decisions/0004-revocable-hashed-share-tokens.md) |
| Custom audience fields | Three locked labels make the explanation contract testable. Free-text personas would blur evaluation. | [`docs/planning/prd.md`](./docs/planning/prd.md) |
| Server-side per-IP rate limit | The browser budget is the first line of defence. A second line is only needed once real traffic patterns exist. | [`docs/planning/spec.md > Open Issues`](./docs/planning/spec.md) |
| Warm charcoal + amber palette | The palette did not survive contact with the build. Five amber surfaces diluted the accent. | [`0005`](./docs/decisions/0005-monochrome-identity-pivot.md) |

Two additional items are known fix-list items, not design decisions:

- The PDF.js worker is currently loaded from `cdnjs.cloudflare.com`. This is an external CDN dependency that should be self-hosted in `public/`.
- `lib/limits.ts` declares `MAX_SOURCE_CHARS = 60_000`; `docs/planning/prd.md` says 20,000. The code is authoritative; the doc is scheduled for reconciliation.

Neither affects the architecture. Both are noted so a reader who sees them is not confused about intent.

---

## 10. Where everything lives

The repo has three kinds of code: client, server, and shared. The file map below reflects that split.

```
app/
  api/decode/              SSE stream: 4 sections + graph
  api/retry-section/       Regenerate one section at temperature 0
  api/fetch-url/           SSRF-guarded readability extraction
  api/share/               Create and count shared decodes
  api/share/[id]/revoke/   Token-verified revoke
  decode/                  Dual-pane workspace
  library/                 Local IndexedDB library
  r/[id]/                  Reading view for a local decode
  r/[id]/map/              Full-bleed concept map
  s/[id]/                  Public read-only share view
  settings/                Theme, budget, shortcuts

components/
  concept/                 React Flow map + inspector
  decode/                  Composer, status bar, result cards
  landing/                 Hero, canvas, nav
  layout/                  Header, logo, theme toggle
  overlays/                Command palette
  providers/               ThemeProvider, MotionConfig, Toaster
  share/                   Share dialog
  states/                  ErrorState
  ui/                      Button, Badge, Input, Panel, Skeleton, Textarea

lib/
  ai.ts                    Gemini model factory (server-only)
  cn.ts                    clsx + tailwind-merge
  format.ts                Title / snippet / markdown utilities
  graph-schema.ts          Zod schema with referential integrity
  limits.ts                MAX_SOURCE_CHARS, MAX_SECTION_CHARS
  local-store.ts           Dexie CRUD (client-only)
  prompts.ts               Prompt construction, paragraph numbering
  rate-budget.ts           Per-browser budget (client-only)
  safe-url.ts              SSRF-safe HTML fetcher (server-only)
  share-store.ts           Neon CRUD (server-only)
  store.ts                 Zustand store
  types.ts                 Shared types (no runtime deps)
  use-decode-stream.ts     SSE parser and orchestration (client-only)
  validation.ts            Zod schemas for every route

tests/
  backend.test.ts          Vitest: validation, prompts, graph schema, safe-url

docs/
  diagrams/                The four SVGs embedded above
  decisions/               ADR series + this document's rationale links
  planning/                Original PRD, spec, scope
```

Shared types live in `lib/types.ts` â€” a file with no runtime dependencies, imported by both client and server code. The only other cross-plane contact is the SSE protocol itself: the event payloads are typed on both sides in `lib/use-decode-stream.ts` (`SseEvent`) and shape-checked in `app/api/decode/route.ts` (the `sseEvent` helper). The two sides are kept in sync by tests, not by a code generation step.

---

## Further reading

- [`README.md`](./README.md) â€” the front door, product overview, quickstart.
- [`docs/decisions/`](./docs/decisions/README.md) â€” the five ADRs that shaped this architecture.
- [`docs/decisions/00-upgrade-plan.md`](./docs/decisions/00-upgrade-plan.md) â€” the full reasoning trail from demo to product.
- [`docs/planning/spec.md`](./docs/planning/spec.md) â€” the original technical spec.
- [`docs/planning/prd.md`](./docs/planning/prd.md) â€” the original product requirements.
- [`docs/planning/scope.md`](./docs/planning/scope.md) â€” the MVP boundaries and explicit non-goals.