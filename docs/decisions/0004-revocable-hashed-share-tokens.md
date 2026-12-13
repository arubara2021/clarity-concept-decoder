# 0004 · Revocable hashed share tokens

---

## Context

Clarity lets a user turn one local decode into a public read-only link. `0001` established that this is the only operation in the product that writes user content to a server, and that the surface must be as small as possible: one row per shared decode, no accounts, no sessions, no user identity beyond a per-browser `nanoid`.

That leaves one open problem: **how does a user un-share a link after they have shared it, without an account to authenticate against?**

Three plausible answers were on the table:

1. **No revocation.** A share is permanent. Simplest possible implementation, but the link cannot be withdrawn if the user shares it to the wrong person, changes their mind, or realizes the decode is wrong.
2. **Account-scoped revocation.** Sign the user up, tie shares to accounts, allow revocation via authenticated session. Correct, but drags in the entire Path B infrastructure that `0001` was built to avoid.
3. **Capability-based revocation.** Each share carries an unforgeable token. Whoever holds the token can revoke the share. The token is generated server-side, returned to the client once, and stored only in the client's local library entry.

Option 3 is the only one that keeps the accountless, local-first character while making the share genuinely revocable. But it raises two design questions that the rest of this ADR answers:

- **How is the token stored server-side?** Plaintext, hashed, or encrypted?
- **What does revocation actually do to the row?** Delete it, flag it, or move it to a tombstone table?

The threat model that matters is narrow but real. Neon is a managed Postgres instance on the free tier. If an SQL injection ever existed in the share routes, or if a misconfigured environment variable leaked `DATABASE_URL`, an attacker who read the `shared_decodes` table could see every share's token. If tokens are stored in plaintext, that is total compromise: the attacker can revoke any share on any user's behalf. If tokens are hashed, the attacker gains *write* power over the table but not *link* power over other people's shares. That distinction matters.

The problem, stated precisely: **given only a browser-held capability token, how do we let the correct user revoke a share, without ever storing anything on the server that would let an attacker impersonate them?**

---

## Decision

**Each share is issued a random 32-character delete token. The server stores only the SHA-256 hash of that token. The client stores the plaintext token locally. Revocation is an unconditional `DELETE` that succeeds only when the supplied token hashes to the stored hash.**

Concretely, in `lib/share-store.ts` and `app/api/share/`:

- **The token is generated server-side with `nanoid(32)`.** 32 characters from the default nanoid alphabet (~62 symbols) is roughly 190 bits of entropy — far beyond brute-force range, and comfortably above the 128-bit threshold generally considered safe for capability tokens.
- **The hash is computed with `node:crypto`'s `createHash("sha256")`.** SHA-256 is fast, unkeyed, and deterministic — all of which matter because we will need to recompute the hash on every revoke request. No salt is used. Salting is unnecessary here because the input is already high-entropy; a salt would only protect against precomputed rainbow tables, which are useless against 190 bits of randomness.
- **The response to `POST /api/share` includes `{ id, deleteToken, url }` in plaintext.** This is the *only* moment the server ever sends the plaintext token. The client immediately persists it inside the `share` field of the corresponding IndexedDB entry.
- **The database column is `delete_token_hash`, not `delete_token`.** The name is the contract: the schema itself documents that no plaintext token exists on the server.
- **Revocation is a single SQL `DELETE`.** `revokeShare(id, deleteToken)` computes `sha256(deleteToken)` and issues `DELETE FROM shared_decodes WHERE id = $1 AND delete_token_hash = $2 RETURNING id`. If the row exists and the hash matches, it is deleted. If the row exists but the hash is wrong, `403`. If no row exists, `404`.
- **`RETURNING id` distinguishes "deleted" from "nothing matched"** without a second `SELECT`. If the delete affected zero rows, a follow-up `SELECT 1 FROM shared_decodes WHERE id = $1` tells us whether the ID existed at all, which lets the route return `403` (wrong token) vs `404` (unknown ID) with one extra query only on the failure path.
- **The client treats `204` and `404` as success.** A share that has already been deleted — by an earlier revoke from another tab, by the user's own cleanup, or by the share never having existed — is in the same "gone" state from the user's point of view. Only `403` (wrong token) is surfaced as an error, because that would indicate a bug.
- **The client deletes its local `share` field on success.** The IndexedDB entry loses its `share: { id, url, deleteToken }` metadata but keeps the decode itself. The decode remains openable in the library; only the share is gone.

The share limit and the token are separate concerns. The limit is enforced by counting rows for the browser identity before INSERT; the token is enforced by the hash comparison at revoke time. Neither depends on the other.

---

## Consequences

### Positive

- **A compromised database does not compromise existing shares.** An attacker who reads `shared_decodes` sees hashes, not tokens. They cannot revoke anyone else's share — they would need the plaintext token, which exists only on the user's device. They *can* delete rows outright with direct DB access, but that is a different threat (destruction of service) than the one this ADR addresses.
- **There is no account system in the revoke path.** The token is the only credential. This keeps `0001`'s local-first promise intact: no identity, no session, no password.
- **Revocation is instantaneous and complete.** The row is gone. `GET /s/[id]` returns `404` on the next request. There is no delay, no cache invalidation, no eventual consistency.
- **The schema documents the security posture.** `delete_token_hash` is legible: anyone reading the SQL sees that the plaintext is not stored. A review that found `delete_token TEXT` would have to ask why; a review that finds `delete_token_hash TEXT` does not.
- **Token exposure is a single moment.** The plaintext token exists in two places: the client's local IndexedDB entry, and one HTTP response body. After that it is only referenced as a hash on the server. This is the smallest possible exposure window for a capability token.
- **The client cannot be tricked into revoking someone else's share by a malicious response.** Because revocation requires the exact token, a forged `204` from a MITM (over TLS this should be impossible, but hypothetically) would only make the client *think* the share was revoked. It would then delete its local entry and lose the token — but the actual server state would still show the share as live. This is annoying but not dangerous.

### Negative

- **Losing the token means losing the ability to revoke.** If the user clears their browser data, loses their device, or manually deletes the local entry without sharing first, they cannot revoke that share. The link remains live until Neon is reset or the row is deleted by an operator with direct DB access. This is the honest cost of capability-based revocation, and it is documented in the share dialog.
- **The client must persist the token before the share is "done."** If the client crashes between the server response and the IndexedDB write, the share exists on the server but the client does not know its token. The current implementation writes the token to local storage synchronously right after `saveDecode`, but a crash in that ~10 ms window is theoretically possible. The failure mode is a lost revocation capability, not a data leak.
- **No audit trail.** Revoking a share deletes the row; the fact that the share ever existed is gone. If we ever need to know "who revoked what, when," this design has nothing to say. That is acceptable at this stage — the product makes no promises about history — but it would be a real limitation if revocation needed to appear in a compliance or abuse report.
- **`views` is lost with the row.** The share tracks a view counter (`views INTEGER NOT NULL DEFAULT 0`) that increments on every read. Revocation deletes the row including the view count. There is no way to know after the fact how many times a revoked share was viewed. This is a fair tradeoff — the alternative is a separate `views` table that survives revocation, which adds complexity for a metric that is not in the product surface anyway.
- **No rate limit on revoke attempts.** An attacker who has the `id` can attempt to revoke with wrong tokens indefinitely. Each attempt is a `DELETE … RETURNING` followed by a `SELECT 1` — cheap, but not free. At real scale, a per-IP rate limit would be the next layer. At current scale, the entropy of the token makes this a non-issue.

### Neutral

- **SHA-256 is not a password-hashing function.** It is a fast hash, deliberately. If the token were low-entropy (a short PIN, a human-chosen word), SHA-256 would be the wrong tool because it would make brute force trivially cheap. But the token is 190 bits of `nanoid`, so the "brute-force cost" is astronomically high regardless of the hash function. Speed is the goal here, not slowness — bcrypt or argon2 would add server CPU for no security gain.
- **The hash is deterministic and unsalted.** Two clients who somehow generated the same token would collide in the hash column, but with 190 bits of entropy that is a bigger-fish problem. Salting would require storing the salt separately, which adds a column and a round-trip without improving the security of a high-entropy token.
- **The 32-character token length is arbitrary but conservative.** 16 characters would be plenty (128 bits), 32 is safe against years of compute advances, and the cost of length is zero. There is no reason to be at the minimum.

---

## Alternatives considered

### Plaintext tokens in the database

Store `delete_token TEXT` and compare with a string equality check. Simpler code, one fewer import (`node:crypto`), one fewer hashing step.

**Rejected** because it turns any read access to the database into a full account takeover for every share on the platform. The threat is not speculative: a leaked `DATABASE_URL`, a SQL injection in a future route, or a misconfigured backup exposes every token in one shot. Hashing converts "database read → revoke any share" into "database read → cannot revoke any share without the client's token." The cost of hashing is one import and one line of code. That is not a close call.

### Encrypted tokens with a server-held key

Store `delete_token_encrypted` and decrypt on read using a key in the environment. Revocation is then "decrypt, compare."

**Rejected** because encryption with a server-held key does not solve the threat this ADR is about. If the database leaks, the key probably leaks too (same environment, same blast radius), and the attacker gets plaintext tokens. If the key does not leak, the attacker gets ciphertext — which is what hashing already gives us, with less machinery. Encryption would make sense if we needed to *recover* the plaintext for some downstream use. We do not — the token is only ever compared, never displayed or reused.

### No revocation at all

Shares are permanent. Removes the token, the hash, the revoke route, and the client's local `share.deleteToken` field entirely.

**Rejected** because it fails a real user expectation. A share dialog that says "you can revoke it at any time" and then has no way to revoke is a broken promise. Option 3 is the only design in this list that keeps the promise.

### Soft-delete: set `revoked_at` instead of deleting the row

The row stays, but `revoked_at` is set. Reads check `WHERE revoked_at IS NULL`.

**Rejected** for four reasons. (1) The row still occupies storage — the 0.5 GB Neon free tier is small enough that deleted-but-not-really-deleted rows matter. (2) `WHERE revoked_at IS NULL` has to be duplicated in every read query forever, which is a maintenance tax. (3) A "revoked" row still contains the payload and the token hash; a database reader can see the decode that was supposedly revoked. (4) The user's mental model is "the share is gone." A `DELETE` matches that model exactly. Soft delete is the right tool when there is a business reason to preserve history (audit, compliance, recovery); none of those apply here.

### Move deleted shares to an archive table

`DELETE FROM shared_decodes … RETURNING *` then `INSERT INTO shared_decodes_archive`. Preserves the row for potential recovery without paying for it in the primary table.

**Rejected** because it is soft-delete with extra steps. It doubles the schema surface (two tables, two sets of indexes), it grows forever with no cap, and it preserves the payload — the exact thing a user who revoked a share asked us not to preserve. No recovery feature needs it. Delete is delete.

### Client-side generated token, server-side stored

The client generates the token, sends it to the server alongside the decode, and the server stores it (or its hash). The client already has it — no extra round-trip field.

**Rejected** because it puts the security-critical randomness in the hands of the client. A malicious or buggy client could send a weak token, a duplicated token, or a predictable token. The server generating the token means the entropy guarantee is ours to make, and the client is a receiver, not a source, of the capability. This is a small cost (one extra JSON field in the response) for a meaningful trust boundary.

### Per-IP rate limit on revoke

Reject `DELETE` requests from the same IP more than N times per minute.

**Deferred, not rejected.** The current implementation does not have it, but it is the natural next layer if revoke traffic becomes abusive. It would live in `app/api/share/[id]/revoke/route.ts` as a check before the DB call. Not added now because the entropy of the token makes blind guessing hopeless, so the only abuse vector is a determined attacker with the `id` but not the token, and even they are rate-limited by the cost of the round-trip more than by us.

---

## What would trigger a reversal

- **If the product ever adds accounts.** With accounts, revocation could be authenticated by session, and the capability token becomes optional. The current design would still work — accounts would be a *second* way to revoke — but the token's role might shrink to "anonymous revoke" or "revoke-before-signin." A superseding ADR would be needed either way.
- **If a compliance requirement forces audit trails.** Soft-delete or an archive table would become necessary. This is the exact scenario the "Soft-delete" alternative above addresses, and it would be worth revisiting if it ever applies.
- **If Neon's free tier grows too small for the live share table.** Currently 10 shares × many users × small payloads per share is well within 0.5 GB. If it stopped being affordable, revocation would be unaffected, but the *share limit* and *retention* policies would need to change first.
- **If a security review recommends a keyed hash (HMAC).** SHA-256 is correct here because the token is high-entropy, but if a future auditor prefers HMAC with a server key for defense-in-depth against database-only compromise, that would be a compatible change. No behaviour would change from the client's point of view.

---

## See also

- [`lib/share-store.ts`](../../lib/share-store.ts) — the `createShare`, `readShare`, and `revokeShare` implementations, and the `delete_token_hash` column definition.
- [`app/api/share/[id]/revoke/route.ts`](../../app/api/share/[id]/revoke/route.ts) — the revoke endpoint that consumes the token.
- [`app/api/share/route.ts`](../../app/api/share/route.ts) — the create endpoint that emits the plaintext token exactly once.
- [`0001 · Local-first with cloud-on-demand share`](./0001-local-first-with-cloud-share.md) — why the share surface is the only cloud write in the product.
- [`components/share/share-dialog.tsx`](../../components/share/share-dialog.tsx) — the client UI that stores the token locally and consumes it on revoke.