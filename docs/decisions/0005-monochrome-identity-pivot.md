# 0005 Â· Monochrome identity pivot

---

## Context

`docs/planning/prd.md` and `docs/planning/spec.md` describe a visual identity with a specific warm palette: `#1A1815` background, `#232019` surfaces, `#33302A` borders, `#EDE8E0` primary text, `#8A8375` secondary text, and one accent â€” an amber (`#E8A33D`) reserved for five surfaces: the logo mark, the active audience control, the Decode action, the command palette's primary affordance, and the signature decode transition line.

The rationale in the planning docs was coherent. A warm charcoal background reads calmer than black. A single amber accent reads warmer than white. The result would feel like "a thoughtful reading app" â€” the exact phrase in `prd.md > Look and Feel` â€” rather than "another dark-mode developer tool." The palette was chosen in the abstract, on a mood board, before a single component existed.

The shipped palette is monochrome. `app/globals.css` defines:

- **Dark mode:** `#000000` background, `#050505` / `#0a0a0a` / `#111111` surface steps, `#f8fafc` primary text with alpha-stepped secondary and tertiary, and one accent â€” `#f8fafc`. The accent is white.
- **Light mode:** `#ffffff` background, `#fafafa` / `#f4f4f5` / `#e4e4e7` surface steps, `#09090b` primary text with alpha-stepped secondary and tertiary, and one accent â€” `#09090b`. The accent is black.
- **Zero amber.** Not in the logo, not in the audience selector, not in the Decode button, not in the command palette, not in the transition line. The word "amber" survives in exactly one place in the codebase: `components/ui/badge.tsx`, where a variant named `"amber"` maps to the neutral style and is never used. It is dead code.

The commit history records the pivot as intentional â€” *"Monochrome identity: black-hole dark theme and paper-white light theme, no decorative color"* â€” but no ADR explains *why*. The gap between the planning documents and the shipped palette is the largest doc-vs-code mismatch in the repository. This ADR closes it.

The problem, stated precisely: **should the shipped palette match the planning documents' warm charcoal + amber, or was the pivot to monochrome correct â€” and if so, why?**

---

## Decision

**Ship monochrome.** Pure black and pure white backgrounds, alpha-stepped grays for surfaces and borders, and one accent that is simply the theme's foreground color. No amber, no warm charcoal, no additional hues. The dual-theme system (light + dark + system) is the identity layer instead of the palette.

Concretely, in `app/globals.css` and `lib/tokens.ts`:

- **Dark mode is "black-hole void."** The background is `#000000` â€” actual black. Surfaces step up through `#050505`, `#0a0a0a`, `#111111` â€” barely-there increments that read as light catching on a matte black object. The hero canvas renders a void with a radial gradient, orbiting particles, and a slight gravitational pull toward the center â€” the "black hole" of the mode's name.
- **Light mode is "paper-white eclipse."** The background is `#ffffff` â€” actual white. Surfaces step *down* through `#fafafa`, `#f4f4f5`, `#e4e4e7` to remain legible on white. The hero canvas renders concentric eclipse rings â€” a different visual strategy for the same hero section, not just an inverted palette.
- **The accent is the theme's own foreground.** `--accent: #09090b` in light mode, `--accent: #f8fafc` in dark mode. This is not laziness; it is the entire point. Every element that was going to be amber â€” the active audience pill, the Decode button, the command palette highlight, the transition line, the focus rings â€” now uses the same color as the text. Colour is replaced by *contrast*.
- **The signature decode transition survived unchanged in mechanism.** When the user clicks Decode, the source textarea dims, a thin line draws itself across the results panel, and four cards rise into place beneath it. The line is now black (on light) or white (on dark) instead of amber. The moment is identical; only the hue changed.
- **The logo mark is monochrome and theme-aware.** `app/icon.svg` renders black on light backgrounds and white on dark via a `prefers-color-scheme` media query inside the SVG. `components/layout/logo-mark.tsx` inherits `currentColor`. The eclipse shape â€” a filled circle masked by a smaller offset circle, with an orbit dot â€” is entirely monochrome.
- **The theme system replaced the palette as the identity surface.** `next-themes` with `attribute="class"`, a three-state cycle (system / light / dark), a 120-degree icon rotation on toggle, and an explicit `defaultTheme="system"`. The two modes are designed separately and the transitions between them are deliberate. This is not "dark mode as an afterthought"; it is the design system's primary feature.

The planning documents are not edited. `docs/planning/prd.md` and `spec.md` are snapshots of what was planned. They are honest about what the author intended before building. This ADR is the record of what was actually built, and why.

---

## Consequences

### Positive

- **The palette is a non-issue on every new surface.** Adding a new component does not require a decision about what color it should be, because there is only one accent and it is the foreground. Badges, alerts, highlights, citation chips, and graph selections all resolve to the same black/white pair. There is no "is this an amber moment?" question.
- **The reading surface is genuinely calm.** The product's job is to be read for ten or twenty minutes at a time. Warm charcoal at `#1A1815` still feels like a background; pure black at `#000000` feels like the page has disappeared and the text is floating. For long-form reading, this is measurably better â€” the eye has no reference surface to anchor on, so it stays on the text.
- **The dual-mode is the identity.** Light mode ("paper-white eclipse") and dark mode ("black-hole void") are not palette inversions â€” they are two different visual directions that share a structural design language. The app has a distinctive *presence* in both modes, which no single palette could have provided.
- **The signature moment transfers cleanly.** The decode transition works in both themes without modification because the line is drawn in `currentColor`. An amber line would have required a second amber for dark mode, and a "cooler amber for dark" question would have followed. Monochrome makes the moment theme-agnostic by construction.
- **The documentation trajectory is honest.** The planning docs say one thing; the shipped code says another; this ADR explains the gap. A reviewer who reads `prd.md`, `spec.md`, and this ADR in sequence gets a *real* story â€” a designer who planned one thing and shipped another because the plan didn't survive contact with the design.
- **The `--accent-tint`, `--accent-ring`, `--danger`, and `--danger-tint` tokens are sufficient for every semantic state.** There is no need for a `warning` color, an `info` color, or a `success` color. Every non-neutral state is either the accent (which is the foreground) or danger (a single red). The token surface stays small.

### Negative

- **The product has no warm identity.** The planning docs wanted "a thoughtful reading app." Warm charcoal and amber deliver that; monochrome reads as "precise" or "editorial" but not "warm." This is a real cost. Whether it is a bigger cost than the noise amber introduced is the judgment this ADR makes.
- **Every result card is a slightly different gray.** Because the palette is entirely monochrome, the hierarchy between TL;DR, Analogy, Jargon Buster, and Takeaway has to be carried by *surface step* and *typography* rather than by color. This is harder to design and easier to make visually monotonous. The shipped result cards use four different treatments (large bold, italic blockquote, definition list, bordered emphasis block) to compensate. It works, but it is a heavier lift than a palette would have been.
- **The stale badge and the recovery card lean on border color alone.** In a warm palette, "results out of date" would have been an amber badge and "this section failed" would have been a red card. In monochrome, the stale badge is a neutral badge with a warning icon and a pulse animation; the error card has a red border (`--danger`) but no red fill. These are subtler and harder to notice at a glance. The mitigation is the pulse animation and the icon, but it is not as loud as the original plan.
- **The dead `amber` variant in `badge.tsx` is a fossil.** It exists because the palette pivot happened mid-build; every badge that was going to be amber was rewritten to neutral, but the variant enum was left behind. It is dead code and is scheduled for removal in the Phase 5 fix list. This ADR does not defend it.
- **The planning documents are now knowingly inaccurate about color.** A reviewer who reads `prd.md` and then looks at the app sees a mismatch. The mismatch is documented (here) and the trajectory is honest (the build log records the pivot), but it is still a mismatch. The alternative â€” rewriting the planning docs to describe the shipped palette â€” would erase the record of what was actually planned, which is worse.

### Neutral

- **The `--bg-void` and `--bg-black-hole` variables in `globals.css` are aliases for `#ffffff` in light mode.** They exist so that the light theme can render the same canvas layout as the dark theme without conditional code. In light mode they resolve to white; in dark mode they resolve to black. This is a small amount of naming debt that this ADR does not correct; the variables are load-bearing and the names are aspirational in light mode.
- **The "paper-white" surface is `#ffffff` â€” pure white.** This technically violates the planning docs' prohibition on pure white (`prd.md > Look and Feel`: *"no pure black, no pure white"*). The prohibition was written for a charcoal palette where pure white would have been a jarring outlier; it makes no sense in a monochrome palette where pure white *is* the palette. The rule is not wrong, it was written for a different design. This ADR supersedes it implicitly.
- **The app respects `prefers-color-scheme` but does not respect `prefers-contrast`.** If the user requests high-contrast mode at the OS level, the app does not respond. A future enhancement could detect this and render a version of the light theme with darker borders and heavier text weights. Not implemented now, not planned for this release.

---

## Alternatives considered

### Keep charcoal + amber exactly as planned

Ship `#1A1815` background, `#232019` surfaces, `#E8A33D` accent. This is what the planning docs say.

**Rejected** because the palette did not survive contact with the build. The problem was not the amber itself, it was that the amber had *five jobs*: the logo, the active audience pill, the Decode button, the command palette's primary affordance, and the transition line. Five amber surfaces meant the color stopped being an accent and started being a *default* â€” the eye had no way to know which amber was the important one. Worse, when citation chips, stale badges, and graph selections were added, every one of them wanted to be amber too, and there was no way to grant it without diluting the color further. The pivot was forced by the fact that the design was being built, not by a preference.

### Keep amber but restrict it to one surface

Amber survives, but only on the Decode button. Everything else becomes monochrome.

**Rejected** because it inverts the problem rather than solving it. With exactly one amber element, the color becomes a mystery â€” a single yellow button on an otherwise monochrome page. It would read as an error state, or a design accident. The signature moment (the transition line) is the *right* surface for the accent, but restricting the accent to the transition line means the Decode button, which is the primary action, has no accent at all. Restricting amber does not solve the dilution problem; it creates a new one.

### Keep amber but use a quieter shade

Replace `#E8A33D` with a muted `#C89B5A` or a desaturated `#9A8A6B`.

**Rejected** because the failure mode of the original amber was not saturation â€” it was that multiple elements were competing for the same visual slot. Muting the shade does not fix the competition; it makes it quieter and harder to notice, which is worse than either extreme. A quiet amber on every surface is the worst possible outcome.

### Amber in dark mode only, monochrome in light mode

Split the palette by theme. Dark mode has the warm charcoal + amber from the plan; light mode is paper-white monochrome.

**Rejected** because it doubles the design surface for no benefit. Every component would need to know which theme it is in and apply the right accent. The dual-theme system already carries a lot of complexity; asking it to also carry a palette change per theme means the `--accent` token becomes a lie in one of the modes. The choice was made to keep one accent per mode â€” the foreground color â€” and let the identity ride entirely on the *character* of the mode (void vs eclipse), not on the color.

### Keep the palette but add a second accent for citations

This was the most tempting alternative. The problem with the original amber was that it wanted to be everywhere; a *dedicated* citation color would have solved the citation-chip collision specifically.

**Rejected** because it solves one collision by adding a new one. With an amber accent for the primary actions and a second accent for citations, the palette has two "special" colors that compete with each other whenever they appear on the same card. The original amber would still have had five jobs; adding a sixth color makes six jobs. The whole design compresses to one accent when the accent is the foreground; compressing to two accents is not a solution, it is a smaller version of the same problem.

### Grey-only palette without themes

Ship one theme â€” a neutral mid-gray with black text â€” and skip the light/dark split entirely.

**Rejected** because it forfeits the strongest part of the shipped design: the two modes as two visual directions. "Black-hole void" and "paper-white eclipse" are not inverted palettes; they are distinct moods that share a structure. A single gray theme would be correct and forgettable. The dual-mode is what makes the app feel *designed* rather than merely *chosen*.

---

## What would trigger a reversal

- **If user testing shows that a subset of users find the monochrome palette hard to parse** â€” for example, users with low-contrast vision who cannot distinguish surface steps from background. A higher-contrast light theme or a dedicated high-contrast mode would be the fix, not a return to amber.
- **If the product adds a feature where color carries semantic meaning** â€” for example, a diff view of two decodes side-by-side, where each side needs to be visually distinct. A second accent would become necessary at that point, and it would not be amber (amber has been burned as a design idea).
- **If a future version reintroduces warm content surfaces** (e.g. a "notebook" mode with a warm paper texture). That would be a *content surface* decision, not an accent decision, and it could be layered on top of monochrome without reinstating the original palette.
- **If the current monochrome feels generic in a user test** â€” for example, if users describe the app as "the same as every other dark mode reading app." The counter at that point would be a stronger visual signature, not a color. The transition line, the logo mark, the void/eclipse hero â€” those are the signature surfaces. If they are not landing, the fix is to sharpen them, not to add amber.

---

## See also

- [`app/globals.css`](../../app/globals.css) â€” the shipped token system, including the `--accent`, `--danger`, and surface steps discussed here.
- [`app/icon.svg`](../../app/icon.svg) â€” the monochrome eclipse favicon with `prefers-color-scheme` handling.
- [`components/layout/logo-mark.tsx`](../../components/layout/logo-mark.tsx) â€” the monochrome logo mark.
- [`components/decode/decode-transition-line.tsx`](../../components/decode/decode-transition-line.tsx) â€” the signature moment, drawn in `currentColor` so it transfers across themes without modification.
- [`docs/planning/prd.md > Look and Feel`](../../docs/planning/prd.md) â€” the original warm-charcoal + amber plan, preserved as written.
- [`docs/evidence/build-log.md`](../../docs/evidence/build-log.md) â€” the build log line that first records the pivot to monochrome.