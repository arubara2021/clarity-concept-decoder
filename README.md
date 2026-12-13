<p align="center">
  <img src="./assets/banner.svg" alt="Clarity â€” understand anything, at your level" width="100%" />
</p>

<h1 align="center">Clarity</h1>

<p align="center"><strong>Understand anything, at your level.</strong></p>

<p align="center">
  <a href="https://nextjs.org"><img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=next.js&logoColor=white" alt="Next.js" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-000000?style=flat-square&logo=react&logoColor=white" alt="React" /></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-strict-000000?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://tailwindcss.com"><img src="https://img.shields.io/badge/Tailwind-v4-000000?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind" /></a>
  <a href="https://ai-sdk.dev"><img src="https://img.shields.io/badge/Vercel_AI_SDK-Gemini-000000?style=flat-square" alt="Vercel AI SDK" /></a>
  <a href="https://dexie.org"><img src="https://img.shields.io/badge/Storage-Dexie_IndexedDB-000000?style=flat-square" alt="Dexie" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-000000?style=flat-square" alt="MIT" /></a>
</p>

---

Clarity is a local-first concept decoder. Paste dense text, drop a PDF, or link a public article, and it rebuilds the material into four structured sections â€” a TL;DR, an analogy drawn from your world, a jargon buster, and one takeaway â€” plus an interactive concept graph. Every claim carries a paragraph citation that jumps to the exact source line.

<!-- â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ -->
<!--  TODO: replace with a real demo GIF (â‰¤10 s loop) or video link.      -->
<!-- â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ -->

> ** Demo:** _(GIF placeholder â€” decode transition: source dims, signature line draws across the results panel, four cards rise into place while tokens stream in.)_

---

## Why it exists

Dense text is written for people who already understand it. Summarizers collapse the structure and lose the reasoning. Clarity keeps the structure and changes only the framing. The audience you choose is a contract, not a tone slider:

| Audience | Assumes | Explains |
|---|---|---|
| **Student** | No domain background | What and why, with analogies from daily life |
| **Executive** | Business literacy, no technical depth | So what and what to do, outcome over mechanism |
| **Developer (Non-ML)** | Software fluency, not ML fluency | How it works, analogies from systems and data |

The same source produces three genuinely different explanations.

---

## Quickstart

```bash
git clone https://github.com/arubara2021/clarity-concept-decoder.git
cd clarity-concept-decoder
cp .env.example .env          # fill in GEMINI_API_KEY and GEMINI_MODEL
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Requires Node 20 (`.nvmrc` pins it). Get a Gemini key at [Google AI Studio](https://aistudio.google.com/apikey).

Sharing requires `DATABASE_URL` (Neon Postgres). Without it, the share action is hidden and everything else works.

---

## Architecture at a glance

![Clarity â€” system overview: three planes, every network boundary](./docs/diagrams/system-overview.svg)

Three planes with one rule: **nothing leaves the browser except three explicit, user-triggered operations.**

- **Browser** â€” React 19, Zustand, Dexie/IndexedDB. Owns all state, all persistence, all file parsing (PDF.js runs client-side).
- **Next.js route handlers** â€” five routes, Node runtime. Own the Gemini API key, the SSRF-guarded URL fetch, and the Neon share writes. Nothing else.
- **Cloud** â€” Gemini for generation, Neon for shared decodes. No auth provider, no analytics, no error tracking, no CDN beyond Vercel's edge.

Full detail: [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## How it works

1. **Ingest.** Paste text, drop a `.pdf` or `.txt` (parsed locally with PDF.js â€” bytes never leave the machine), or paste a public URL (extracted server-side through an SSRF-guarded fetch + Mozilla Readability).
2. **Choose audience.** Student, Executive, or Developer (Non-ML). The contract line under the selector states exactly what each label promises.
3. **Decode.** Press the dock button or hit Enter. The source dims, a signature line draws across the results panel, and four sections stream over Server-Sent Events â€” one section at a time, token by token, with breathing skeletons and a live caret.
4. **Audit.** Click any citation chip to jump to the supporting paragraph. Open the concept map, drag nodes, click one to inspect its incoming and outgoing relationships.
5. **Keep it.** Every decode saves automatically to a private IndexedDB library. Search, sort, rename, bulk-delete, or reopen in a calm reading view.
6. **Share (optional).** One click creates a revocable, read-only link stored as one row in Neon. Ten live shares per browser, revocable with a per-share delete token. Nothing else from your library is ever uploaded.

The streaming protocol, the card state machine, and the prompt architecture are each documented in [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Feature highlights

**Audience-aware decoding.** Three contracts, three prompts. The audience changes what the model is allowed to assume, not just the adjectives.

**Source-grounded citations.** Every sentence can carry a `[pN]` marker. The frontend parses single and grouped markers into superscript chips. Clicking one opens the source panel, scrolls to that paragraph, and highlights it for 1.4 seconds.

**Interactive concept map.** React Flow with Dagre layout. Directed edges, bezier curves, glass inspector showing incoming and outgoing relationships per node.

**Local-first storage.** Decodes, rate budget, and session identity live in IndexedDB. PDF extraction runs in the browser. Nothing leaves the device until the user presses Share.

**Streaming everywhere.** SSE over a `ReadableStream`, one section at a time, tokens flushed on animation frame. Sections render progressively with skeletons that collapse as text arrives.

**Partial-failure recovery.** A section that fails mid-stream shows a retry card. Completed sections are preserved byte-for-byte. A second failure offers a full retry. Completed work is never lost.

**Revocable sharing.** One decode, one row in Neon, one delete token (SHA-256 hashed at rest). Revoke at any time. Ten shares per browser identity.

**SSRF-safe URL extraction.** DNS resolution, private-range rejection, manual redirect handling, 5 MB cap, 10 s timeout, HTML-only content type.

**Rate budget.** Twenty decodes per hour, enforced client-side, visible in `/settings`.

**Command palette.** `Cmd+K` / `Ctrl+K`. Focus source, decode, switch audience, open library, open settings, share, copy link, clear result. Keyboard-first.

---

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack) |
| Language | TypeScript, strict |
| Styling | Tailwind CSS v4 with CSS variables |
| State | Zustand with `subscribeWithSelector` |
| Animation | Motion (Framer Motion) |
| Local DB | Dexie (IndexedDB) |
| Cloud DB | Neon Postgres (serverless driver) |
| AI | Vercel AI SDK + Google Generative AI (Gemini) |
| Graph | React Flow + Dagre |
| Parsing | PDF.js, Mozilla Readability, JSDOM |
| Validation | Zod |
| Overlays | Radix Dialog, cmdk |
| Toasts | Sonner |
| Theme | next-themes |
| Tests | Vitest |

---

## What's interesting

Four pieces of the build worth reading if you want a sense of the engineering beyond the feature list:

**The SSE protocol and the flush loop.** Token deltas arrive at 30+ per second. React cannot re-render on each one without visible jitter. `lib/use-decode-stream.ts` batches incoming tokens into a per-section buffer and flushes once per animation frame. Sections that finish keep their content; sections that fail emit `section-error` and the client offers per-section retry. The protocol is small (eight named events) and mirrored exactly by the state machine in `lib/store.ts`.

**The SSRF guard.** `lib/safe-url.ts` resolves DNS before it opens a socket, rejects private IPv4 and IPv6 ranges, handles redirects manually with a cap of 3, enforces a 5 MB body limit with mid-stream abort, and refuses non-HTML content types. The route is public by design â€” a user can point it at any URL â€” so the guard has to assume the input is adversarial.

**The share token model.** Each share gets a 32-character `nanoid`, returned in plaintext exactly once, and stored as SHA-256 on the server. A database read does not give an attacker the ability to revoke anyone's share. Revocation is a `DELETE`, not a soft-delete flag â€” deleting means deleting. The full reasoning is in [ADR 0004](./docs/decisions/0004-revocable-hashed-share-tokens.md).

**The prompt architecture.** Five blocks (`<role>`, `<audience>`, `<source>`, `<task>`, `<constraints>`), paragraph-numbered source with an explicit untrusted-input boundary, three audience contracts, per-section format ceilings (TL;DR â‰¤ 25 words, Takeaway â‰¤ 20, Jargon is a fixed `term -> translation` grammar with no prose). The model is not allowed to drift into essay mode.

---

## Docs

If you are reviewing this repository, the four files below cover everything:

| File | What it covers |
|---|---|
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Three planes, decode pipeline, SSE protocol, state machine, data model, prompt architecture, security model, recovery, tradeoffs |
| [`docs/decisions/`](./docs/decisions/README.md) | Five ADRs â€” local-first, client-side PDF parsing, SSE over WebSockets, hashed share tokens, monochrome identity pivot â€” with an index that explains how they relate |
| [`docs/diagrams/`](./docs/diagrams/) | Four SVGs embedded in `ARCHITECTURE.md`: system overview, decode sequence, data model, card state machine |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Setup, scripts, PR style, how to add a new result section |

The original planning artifacts â€” the PRD, the technical spec, and the MVP scope â€” are preserved in [`docs/planning/`](./docs/planning/). They describe what was planned. `docs/decisions/` describes what shipped. Where the two disagree, the ADRs are the honest record: they explain what changed and why.

---

## What I'd do next

Four things, ordered by how much they'd improve the product:

1. **Self-host the PDF.js worker.** It currently loads from `cdnjs.cloudflare.com`. Self-hosting removes a third-party dependency on the parse path and lets the app work fully offline for file ingestion.
2. **Server-side per-IP rate limit.** The browser budget protects the free Gemini tier from one user pasting the same paper ten times. It does not protect against a hundred users doing the same. A per-IP limit on `/api/decode` is the natural second layer â€” it was deferred because it should be sized against real traffic, not guessed at.
3. **Sentence-level citations.** Paragraph-level carries most of the trust value at a fraction of the layout complexity. Sentence-level is the natural next step and would require both a tighter prompt contract and a more careful citation marker grammar.
4. **PWA install target.** The app is already local-first; caching the shell would make it a genuinely offline tool for opening past decodes on any device.

Full reasoning on what was deferred and why: [`ARCHITECTURE.md Â§ Tradeoffs`](./ARCHITECTURE.md#9-tradeoffs-and-what-is-deferred).

---

## License

MIT â€” see [`LICENSE`](./LICENSE).

---

<p align="center">
  <sub>Built for Devpost Build With AI: Basics â€” October 2026</sub>
</p>