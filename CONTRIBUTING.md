# Contributing

Thanks for reading the code. This is a small, single-author project, but it is built the way a team would build it — planning docs, ADRs, a state machine, a test suite — so that contributions are reviewable and the reasoning survives turnover.

This guide covers the minimum you need to open a PR that gets merged quickly.

## Setup

Requires Node 20 (`.nvmrc` pins it), npm, and a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/arubara2021/clarity-concept-decoder.git
cd clarity-concept-decoder
cp .env.example .env       # fill in GEMINI_API_KEY and GEMINI_MODEL
npm install
npm run dev
```

The app runs at `http://localhost:3000`. Sharing is disabled without `DATABASE_URL`; everything else works.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server (Turbopack) |
| `npm run build` | Production build — must pass before PR |
| `npm run typecheck` | `tsc --noEmit` — must pass before PR |
| `npm run lint` | ESLint — must pass before PR |
| `npm run test` | Vitest backend suite — must pass before PR |

All four gates are what CI runs, and what a reviewer will run locally before approving. A PR that does not pass them will not be reviewed.

## Where things live

Read [`ARCHITECTURE.md`](./ARCHITECTURE.md) first — it explains the three planes, the decode pipeline, the SSE protocol, and the card state machine. If you are touching a route handler, read the matching ADR in [`docs/decisions/`](./docs/decisions/README.md).

The one rule that is not obvious from the tree: **`lib/local-store.ts` is client-only and `lib/share-store.ts` is server-only.** Do not import one from the other's plane. Shared types live in `lib/types.ts` and have no runtime dependencies.

## Adding a new section

The four sections (`tldr`, `analogy`, `jargon`, `takeaway`) are enumerated in exactly seven places. To add a fifth:

1. `lib/types.ts` — extend `DecodeSection` and `Sections`.
2. `lib/limits.ts` — add an entry to `MAX_SECTION_CHARS`.
3. `lib/validation.ts` — add the section to `decodeSectionSchema` and `sectionsSchema`.
4. `lib/prompts.ts` — add entries to `sectionInstruction` and `formatConstraint`, and extend `audienceGuidance` if the new section needs a per-audience framing.
5. `app/api/decode/route.ts` — add the section to the `sections` array in the order it should stream.
6. `components/decode/result-cards.tsx` — add a card renderer in `renderSectionBody` and an entry in `cardClasses`.
7. `tests/backend.test.ts` — add at least one prompt test asserting the new instruction appears.

A new section is a product decision, not a code decision. Open an issue describing what it would add before you write the PR — the four-section contract was chosen deliberately (see [`docs/planning/prd.md`](./docs/planning/prd.md)).

## PR style

- **One concern per PR.** If the diff touches both a bug fix and a refactor, split it.
- **Commit messages:** `type: short description` — `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`. One line, under 72 characters. Body optional.
- **If a change reverses a decision in an ADR**, add a superseding ADR under `docs/decisions/` in the same PR. Do not edit the old ADR.
- **If a change contradicts the planning docs**, update the doc in the same PR — the code is not allowed to be ahead of its documentation for more than one commit.
- **Tests are expected for behaviour changes in `lib/`.** The route handlers and the safe-url fetcher already have coverage; add cases next to the existing ones.
- **No new dependencies without a note in the PR description** explaining what they replace or what they unlock. The current dependency list was curated; the bar for additions is high.

## What gets rejected

- Anything that sends the user's source text or library to a server outside the three explicit paths (Gemini stream, URL fetch, explicit share).
- Anything that breaks the local-first boundary: no analytics, no error tracking, no telemetry of any kind.
- Anything that adds a paid service to the critical path.
- Anything that reverses an ADR without a superseding ADR.

Everything else is negotiable in an issue.