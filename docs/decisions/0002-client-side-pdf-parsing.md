# 0002 Â· Client-side PDF parsing

---

## Context

Clarity's input is dense text. Users do not have dense text in their clipboard; they have it in a PDF. The first version of the product accepted pasted text only, and the first feature request from every tester was *"can I drop a file?"*.

The naive implementation is a server route â€” `POST /api/upload` receives the file, parses it with `pdfjs-dist`, returns the extracted text, and the client drops it into the textarea. This is the pattern every PDF-handling web app follows. It is what the original `spec.md` planned. It works on `localhost`. It is also **not deployable on Vercel's free tier**, for three independent reasons.

### Reason 1 â€” request body limit

Vercel Functions cap request bodies at **4.5 MB**. This is a hard platform limit, not a tunable setting. A 6 MB research paper, a 10 MB contract, a 15 MB annual report â€” none of these ever reach the handler. The request is rejected at the edge before any code runs. Roughly 40% of the PDFs a knowledge worker handles exceed 4.5 MB.

### Reason 2 â€” memory ceiling

Even under 4.5 MB, the parse must fit in the function's memory budget. Vercel gives functions roughly **128 MB to 1 GB** depending on configuration, with a default that is closer to 128 MB on Hobby. `pdfjs-dist` in the browser build is a full PDF renderer â€” it loads the file into a `Uint8Array`, builds an internal document model, and materialises text content page-by-page. A 10 MB PDF commonly peaks at **200â€“500 MB of RSS during parse**. On Hobby's default allocation the function is killed mid-parse with a 503 and no useful error surfaced to the client.

### Reason 3 â€” CPU-bound execution time

PDF parsing is synchronous, CPU-heavy work. A 50-page paper with tables and formulas can take **5â€“15 seconds** end-to-end. On Vercel Hobby, the function budget is 300 seconds with Fluid Compute but shared across the request lifecycle. If a user drops a PDF and *then* clicks Decode, the streaming request and the parse request are competing for the same function time. If the parse is slow enough, the subsequent decode is throttled or times out.

The three limits compound. A PDF below 4.5 MB usually fits in memory; a PDF that fits in memory is usually small enough to parse quickly. But the ceiling is set by the *worst* case, and the worst case is a large paper the user genuinely wants to understand.

The problem, stated precisely: **how do we accept PDFs of realistic size, parse them reliably, and keep the parse off the same resource budget as the decode?**

---

## Decision

**Parsing runs in the browser.** The file never leaves the user's machine. `pdfjs-dist` is imported lazily on first use, parses the file against the browser's own memory and CPU budget, and returns extracted text directly to the textarea. There is no `/api/upload` route.

Concretely:

- **`source-composer.tsx` owns the parse.** A file drop or picker event calls `handleFile()`, which reads the file's `arrayBuffer()`, feeds it to `pdfjs.getDocument()`, iterates pages with `getTextContent()`, and joins the resulting strings. This is roughly 60 lines of code with no server involvement.
- **`pdfjs-dist` is dynamically imported.** The main UI bundle does not include it. On first PDF drop, `await import("pdfjs-dist")` fetches the library (~1â€“2 MB minified) and it caches in the browser after that. Users who never touch a PDF never download it.
- **The worker is instantiated from `pdfjs.GlobalWorkerOptions.workerSrc`.** Parsing happens in a Web Worker, not on the main thread, so the UI stays responsive.
- **The result is clamped to `MAX_SOURCE_CHARS`** before entering the store. A 200-page PDF producing 800 K characters of text becomes the first 60 K, which is what the decode prompt can consume anyway.
- **File size is capped at 20 MB** on the client before any parse begins, with a clear message that tells the user to paste the relevant section instead.
- **The same code path handles `.txt`** via the browser's native `file.text()`. No server route, no shell-out, no dependency.

The client-side parser is the only parser. There is no fallback, no hybrid mode, no "large files go to the server." The Vercel function is not in the PDF path at all.

---

## Consequences

### Positive

- **File bytes never leave the machine.** A user dropping a confidential contract, an internal spec, or an unpublished paper is not sending it anywhere. This is the same privacy boundary that `0001` established for the library, extended to ingestion.
- **The 4.5 MB ceiling disappears.** Files are limited only by the browser's ability to allocate a buffer, and the app explicitly caps that at 20 MB as a UX decision, not a platform one.
- **The memory ceiling disappears.** A modern laptop has 8â€“32 GB of RAM. A 500 MB parse spike is irrelevant. On a phone, the ceiling is real but is measured against a real, understandable limit ("this file is too large for the browser") rather than a mysterious 503 from a function.
- **The parse does not compete with the decode.** It runs on the user's machine, in a separate Web Worker, on entirely separate resources. A user can drop a PDF while a previous decode is still streaming, and neither degrades the other.
- **Offline parsing works.** A user with no network can drop a PDF, extract text, and see it in the editor. The decode itself needs Gemini, but the ingestion path does not.
- **The worker dependency tree stays clean.** No `serverExternalPackages: ["pdfjs-dist"]` in `next.config.ts`, no `pdfjs-dist` in any route handler, no bundle weight on the server. The library is client-only by construction.

### Negative

- **A 1â€“2 MB JavaScript download on first PDF use.** This is real, and it is the price. The mitigation is lazy loading plus HTTP caching; the user pays once, and only if they use the feature.
- **The browser must have enough memory.** A 20 MB PDF on a 2 GB Android phone with a dozen tabs open may fail to parse. The 20 MB cap and the honest error message are the whole answer to this.
- **No OCR.** `pdfjs-dist` extracts embedded text from digital PDFs. Scanned PDFs produce empty strings, and the app says so explicitly rather than pretending to "support PDFs." OCR is a separate, much larger dependency; it was deferred in `scope.md` and remains deferred.
- **The worker must be loadable.** The current implementation loads the worker from `cdnjs.cloudflare.com`. If that CDN is down, PDF parsing fails. A future commit will self-host the worker in `public/` to remove the third-party dependency; until then this is a known limitation, tracked in the Phase 5 fix list.
- **No server-side validation of the parse.** The server has no way to reject a malicious file, because the server never sees the file. This is a fair tradeoff for the current threat model â€” the user's own browser is the only place the file is read â€” but it does mean the file is trusted to the browser's PDF parser, not to any additional layer we control.

### Neutral

- **The extracted text is an approximation.** PDF.js is excellent but not perfect; complex layouts, multi-column papers, and embedded formulas will occasionally produce text in the wrong order or with stray whitespace. This was also true on the server. The difference is that the user can now see the extracted text immediately and edit it before decoding, which makes the failure visible and correctable.
- **The 20 MB cap is a product decision, not a technical one.** A browser could technically parse a 100 MB PDF. The cap exists because past that size, the parse is slow enough that the user would prefer to paste the relevant section. It is set where it is so that the failure is fast and the message is honest.

---

## Alternatives considered

### Option A â€” Client-direct upload to blob storage, then server-side parse

The browser uploads to Vercel Blob (or S3), the server fetches from blob, parses, returns. This solves Reason 1 (the 4.5 MB body limit) because the upload is a direct-to-storage PUT that bypasses the function body limit entirely.

**Rejected** because it does not solve Reasons 2 or 3. The function that fetches and parses still hits the memory ceiling, still spends the CPU budget, and now adds a storage dependency, a three-step handshake (request presigned URL â†’ PUT â†’ POST to trigger parse), and a third-party service to the critical path. All of that, to move a problem rather than fix it.

### Option B â€” Client-side parsing (chosen)

The browser parses. Solves all three reasons. Adds one cost (the library download). Matches the local-first architecture.

**Chosen.** See *Decision* above.

### Option C â€” Hybrid: client parses small files, server parses large ones via blob

Small files (<2 MB) parse client-side; large files take the Option A path. Best of both worlds on paper. Two code paths, two error surfaces, two failure modes to test, and the server path still hits the memory ceiling for genuinely large files.

**Rejected** because maintaining two parsers doubles the edge-case surface for a benefit that only accrues to users with 5â€“20 MB PDFs â€” a small fraction, and one whose needs are met acceptably by Option B. If large-file support becomes a real product need, Option C can be added later; the client-side path stays intact either way, so this is not a one-way door.

### Option D â€” Third-party PDF extraction API

Send the file to an external service (Adobe PDF Extract, AWS Textract, etc.) and receive back structured text. Removes the parse from our code entirely.

**Rejected** on two grounds. First, it puts a paid service on the critical path, violating the constraint in `scope.md` that no paid service sits on the free-tier path. Second, it breaks the privacy boundary that `0001` established â€” the file would leave the user's machine to a third party we do not control, which is exactly the architecture Clarity exists to differentiate from.

### Option E â€” Preload the library, no lazy load

Bundle `pdfjs-dist` in the main client bundle so the parse is instant when the user drops a file.

**Rejected** because it costs every user 1â€“2 MB of JavaScript whether or not they ever use a PDF. The vast majority of first-time users paste text. Lazy loading is the correct default for a feature that is optional and expensive.

---

## What would trigger a reversal

- **If the browser memory ceiling becomes the real bottleneck** â€” for example, if the average target document grows to 50+ MB and users on low-end devices are regularly failing to parse. Option C would then be the right move, not a rewrite of Option B.
- **If OCR becomes a product requirement** â€” scanned PDFs are the largest class of unsupported inputs. OCR (`tesseract.js` or similar) can run client-side, so this would be an addition to the current decision, not a reversal.
- **If the third-party worker CDN becomes unreliable.** This is a small fix (self-hosting the worker), not an architectural change, but it is worth noting that the current implementation has one external dependency that the ADR does not endorse as permanent.
- **If a legal requirement forces server-side scanning of uploaded files** (malware, compliance, etc.). This would invert the decision and would drag the whole privacy story with it.

---

## See also

- [`components/decode/source-composer.tsx`](../../components/decode/source-composer.tsx) â€” the parser implementation.
- [`lib/limits.ts`](../../lib/limits.ts) â€” the `MAX_SOURCE_CHARS` cap that applies to extracted text.
- [`0001 Â· Local-first with cloud-on-demand share`](./0001-local-first-with-cloud-share.md) â€” the broader privacy boundary this decision inherits from.
- [`00-upgrade-plan.md`](./00-upgrade-plan.md) â€” the "File Parsing Decision" section, which lays out the same reasoning at greater length with the platform's original numbers.