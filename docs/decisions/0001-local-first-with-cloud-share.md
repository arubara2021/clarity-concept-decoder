# 0001 Â· Local-first with cloud-on-demand share

---

## Context

Clarity translates dense text into a structured mental model. A decode is expensive (one Gemini call per section, four sections plus a graph), and it produces something worth keeping: the reader will want to revisit it, search it, and occasionally show it to someone.

The naive architecture for a web app that generates artifacts is **cloud-first**: post the source to a server, save the result to a database keyed by a user account, serve it back. This is how almost every "AI summarizer" is built. It is also wrong for Clarity's specific shape, for five reasons:

1. **Accounts are the tax, not the feature.** A user who wants to try the tool would have to sign up first. That is a funnel death.
2. **The library has no user benefit from being on a server.** The user opens it on one device. Cross-device sync is a feature, not the default requirement.
3. **The server becomes a privacy surface.** A server that holds the user's pastes is a server that must be secured, explained in a privacy policy, and defended against exfiltration. None of that proves the kernel.
4. **The free tier cannot afford it.** Neon's 0.5 GB free tier is dwarfed by Vercel's function limits if we start storing full decodes per user. Every extra row is a row that could have been on the user's disk.
5. **The build order is inverted.** Path B ("platform") spends the budget on infrastructure. Path A ("depth") spends it on the magic. A solo hackathon project cannot afford Path B and prove the kernel in the same six weeks.

At the same time, **pure local-only** fails one concrete user need: sharing. A reader who has decoded something remarkable needs to say *"look at this"* with a link. Describing the result in prose is not the same thing.

The problem, stated precisely: *what is the smallest cloud surface that lets a local-first tool still support sharing?*

---

## Decision

**The browser is the source of truth. The cloud holds only decodes the user has explicitly shared, and only because a link must be reachable from another browser.**

Concretely:

- **All decodes live in IndexedDB.** The Dexie database `clarity` with a single table `decodes` keyed by a `nanoid(16)` is written to on every completed decode (`lib/local-store.ts > createLocalDecode`). Nothing else knows the decode exists.
- **The session identity is a `nanoid(16)` in `localStorage` under `clarity.session.id`.** It is used for exactly one thing: counting how many shares this browser has created, to enforce the ten-share limit server-side. It is not an account, not a session, not an identity in any user-facing sense.
- **The rate budget lives in `localStorage`** (`clarity.rate-budget.v1`), enforced client-side. Twenty decodes per rolling hour. The server does not know who called.
- **Share is opt-in and singular.** The client sends one decode to `POST /api/share`. The server writes exactly one row to `shared_decodes` and returns `{ id, deleteToken, url }`. The client stores `{ id, url, deleteToken }` back on the local `decodes` row so it can revoke later.
- **Public reads of shared decodes go through `GET /s/[id]`, which reads Neon and renders server-side HTML.** That is the only read path that touches the cloud, and it exists only because a stranger's browser cannot access the sharer's IndexedDB.
- **If `DATABASE_URL` is absent, sharing is hidden.** The rest of the app â€” decode, library, command palette, concept map, reopen past decodes â€” works perfectly with no server beyond Gemini.

The boundary is enforced by file layout: `lib/local-store.ts` is client-only; `lib/share-store.ts` is server-only and refuses to load if `DATABASE_URL` is unset. The two never share a module.

---

## Consequences

### Positive

- **Privacy is an architecture fact.** Text the user pastes never leaves the machine unless they press Share. The privacy claim is not a policy page; it is a structural property.
- **The library survives refresh, offline use, and Gemini outages.** `listDecodes()` reads IndexedDB; it does not care whether the network exists.
- **The free tier scales.** Storage cost is one JSONB row per *shared* decode, not per *decode*. A user who decodes a hundred papers and shares none costs Neon zero bytes.
- **The share boundary is legible.** The share dialog says exactly one thing: *"Sharing stores this one decode on the server so anyone with the link can read it. Nothing else from your library is uploaded."* That sentence is true because the architecture forces it to be true.
- **The kernel is what a judge or reviewer sees.** Not a CRUD app. The product is the decode transition, the streaming, the citation trust layer â€” none of which required an account system to build.

### Negative

- **No cross-device sync.** A user who decodes on their laptop cannot reopen on their phone. This is deferred, not denied â€” see *Alternatives considered* below.
- **Two storage layers coexist.** The user's mental model has to hold both: *my library is here, my shares are there*. The share dialog bridges this, but it is a real complexity tax.
- **Deleting a local decode does not revoke its share.** They are separate actions with separate consequences. This is documented in the PRD but is a genuine footgun for a careless user.
- **A user who clears browser data loses their library.** There is no server backup. This is the correct tradeoff for local-first, but it is a real failure mode that will surprise someone.
- **The share limit is trivially bypassed by clearing `localStorage`.** The identity is not signed. It is abuse prevention, not security. A determined user can start over.

### Neutral

- **The share record is a single table.** Schema evolution, if needed, will require migrating a JSONB payload rather than altering typed columns. This is a deliberate simplification; the shape of the decode is more likely to evolve than the shape of the table.
- **Revocation depends on the client holding the token.** If the client loses its local entry (browser reset, device lost), the user cannot revoke their own share. The link remains live until Neon is reset or an operator intervenes. This is acceptable at this scale and is documented.

---

## Alternatives considered

### Path B â€” Cloud-first with accounts

Full auth provider (Clerk / Auth.js), per-user storage, cross-device sync, a privacy policy, a support burden. Total cost: 5â€“10Ã— the work of the current build, and it proves nothing about whether the kernel lands.

**Rejected** because it spends the entire hackathon budget on infrastructure before the magic is validated. The rule that decided this is: *every product that ever became a platform started as a sharp tool for one person.* Accounts come after the tool is worth signing up for. If the tool is not worth it, accounts cannot save it.

### Local-only, no share

Everything runs in the browser; no cloud at all. Smallest possible surface, simplest possible privacy story. Smallest possible product â€” a tool you cannot show anyone.

**Rejected** because it collapses the tool's reach to a single person. A reader who cannot share a decode must describe it, which is exactly the friction the tool was built to remove. Sharing is the smallest feature that lets a local-first tool escape the room.

### Cloud-only, no local library

Every decode goes to Neon immediately, keyed by session identity or IP. Simplest to reason about â€” one storage layer, one code path.

**Rejected** because it collapses the privacy story entirely. Every paste is on a server. Every decode is a database row the user has to trust us to protect. This is the summarizer architecture Clarity exists to differentiate from.

### Hybrid: local storage + periodic background sync

Decode locally, then silently sync the library to a cloud bucket for durability. Best of both â€” local performance, server-side backup.

**Rejected** because it multiplies the privacy surface without solving the actual problem. A background sync is a server that holds the user's pastes, which is exactly the thing we refused to build. It also requires auth, which drags Path B back in through the side door.

### Share-by-embedding (encode the whole decode in the URL)

The share link is the decode, compressed and base64-encoded into the URL. No database at all. `https://clarity.app/s/#eyJ0ZXh0Ijoi...`

**Rejected on practical grounds:** a typical decode is 3â€“8 KB of text plus a graph, which base64 expands by ~33%. That is a 4â€“10 KB URL, which will be truncated by Slack, Discord, email clients, and some browsers. It also makes revocation impossible â€” you cannot delete a link someone already has. This was the most tempting alternative and would have been right if the average decode were 500 bytes instead of 5 KB.

---

## What would trigger a reversal

- **If a meaningful fraction of users open the library more than once, from more than one device, and ask for sync.** The current architecture is correct only while single-device is the default behaviour. Sync would be a new ADR (0006), not an edit to this one.
- **If a legal or compliance requirement forces server-side data retention.** Unlikely at this stage, but it would invert the whole decision.
- **If Neon's free tier becomes unaffordable.** The share table is currently cheap; if it stops being cheap, the *share* feature would be cut, not the local library.
- **If the ten-share abuse limit is exhausted by real traffic.** A server-side per-IP rate limit would be the next layer, not an architectural change.

---

## See also

- [`00-upgrade-plan.md`](./00-upgrade-plan.md) â€” the full reasoning trail including the tiered feature ranking that placed the local library ahead of the motion system.
- [`lib/local-store.ts`](../../lib/local-store.ts) â€” the client-only persistence layer.
- [`lib/share-store.ts`](../../lib/share-store.ts) â€” the server-only share layer.
- [`docs/planning/spec.md`](../../docs/planning/spec.md) â€” the original technical spec that this decision formalised.
- [`docs/planning/prd.md`](../../docs/planning/prd.md) â€” the product requirement that motivated it.