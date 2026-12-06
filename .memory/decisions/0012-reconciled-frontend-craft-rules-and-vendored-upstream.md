# ADR-0012: Reconciled Frontend Craft Rules with a Vendored, Pinned Upstream Reference

**Status:** Accepted (2026-12-06; spec locked, execution gated on v3.3.0 + v3.4.0 merging)
**Date:** 2026-12-06
**Deciders:** Ralph B (human, outer loop), `cf-architect`

> Numbering note: `0010` is already used twice (`design-md-contracts…` and `mission-control…`). This ADR takes the next free number, `0012`. Renumbering the duplicate `0010` is a separate hygiene task.

## Context
`google-gemini/demolab` ships `gemini-frontend-design` (Apache-2.0, a single 16 KB SKILL.md, no code). Google reports that blind judges preferred designs made with it 67% of the time over no skill and 75% over popular third-party design skills (Gemini 4). Our `cf-design-tokens` guidance (`vibe-design-and-ux-rules.md`) contradicts it on six points: an every-page 50% hero, a secondary CTA, a stats strip / bento rhythm, a glassmorphic header, three font families including mono, and no body type-scale budget. Our starter token palette (sand / terracotta / espresso) is the model default that upstream warns about. If we install the upstream skill next to ours, both trigger on the same tasks with opposite instructions.

## Options
1. **Install upstream as a standalone skill** (`npx skills add`). Unpinned, collides with `cf-design-tokens`, and is invisible to our gates and Academy traceability.
2. **Rewrite all of it ourselves.** Loses upstream's evaluation-tuned wording and creates upkeep work for us.
3. **Fork and edit the upstream file.** Upstream updates become painful merges, and attribution gets muddy.
4. **Reconcile our normative rules to agree with upstream, vendor upstream verbatim as an on-demand reference pinned by sha256, and build deterministic gates ourselves.**

## Decision
Option 4.
- `vibe-design-and-ux-rules.md` stays **normative** and is rewritten to adopt upstream's six resolutions, with four documented deviations (GEO FAQ, glass only over media with composite contrast, em-dash as a warning, status chips in data tables).
- The upstream file is vendored byte-identical at `skills/cf-design-tokens/references/upstream/gemini-frontend-design.md` with a `vendored-from:` header, pinned in `skills-lock.json` (v3.3.0 `design-md` mechanism), at commit `6a5e364114af46a31afd64f833a41e3d83271da6`, body sha256 `ddb259be8994bd83beaac0c70eaa0d199175c4b54e4200bed5b82c0ec1614e23`. It lives under `references/`, so it can never trigger as a skill.
- We own enforcement: typography tokens, `cf.placeholder` primitives, `generate-tokens --strict` craft checks, and `audit-frontend-craft.mjs`. Judgment items go to a rendered critique rubric run by the `browser` subagent.
- Upstream changes are picked up by a human-reviewed diff against the pinned SHA, never applied automatically.

## Consequences
- **Positive:** a single source of truth; vendor-tuned craft depth for free; machine oracles for the checkable half of the rules; clear attribution; zero new dependencies.
- **Negative:** the template's primary color changes (a one-line test update); the v3.3.0 `design-md` byte-identical template guard needs a regenerated golden; the upstream numbers are Gemini-4-specific, so we run our own blind A/B (spec S12) before claiming improvement.
- **Neutral:** existing sites (Academy, GT-Alpaca, herd_and_co) are untouched until they opt in.
