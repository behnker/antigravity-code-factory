# ADR-0011: Visual Asset Briefs, Hash-Bound Sign-Off & C2PA Provenance Gate (`cf-visual-assets`, v3.4.0)

**Status:** Accepted (2026-12-06, with spec lock)
**Date:** 2026-12-06
**Related Spec:** [`plans/visual-assets-spec.md`](file:///Users/ralphb/Projects_Personal/Project_Antigravity/plans/visual-assets-spec.md)
**Depends on:** [`0010-design-md-contracts-and-pinned-upstream-adapter.md`](./0010-design-md-contracts-and-pinned-upstream-adapter.md) (v3.3.0)

## Context
AI-generated images (Nano Banana via the Gemini API) are now part of Factory deliverables: website heroes, Academy art, product video keyframes. Nothing governs them. Prompts aren't reproducible. Google's C2PA metadata can be stripped without anyone noticing. Dimensions drift from what was declared, which causes layout shift. High-risk content (people, logos, claims from web search, translated copy, hero imagery) never gets human sign-off. Google's prompting guide gives clear, checkable rules, but nothing enforces them.

## Decision
1. **Add a 21st skill, `cf-visual-assets`, that governs images but never generates them.** Generation goes through the installed Gemini API plugin (`gemini-api image`). The plugin itself keeps no keys, makes no network calls, and has zero dependencies.
2. **Make `ImageBrief` JSON the source of truth.** It's a discriminated union over the guide's five operations. Prompts are composed from it deterministically and committed.
3. **Use a dated, pinned `model-capabilities.json`.** It includes the full output-dimension table, because the named aspect ratio isn't exact (16:9 → 1376×768). The dimension gate compares against this table, not a calculated ratio.
4. **Keep a hash-bound manifest** (`assets.manifest.json`). Sign-off records `sha256AtApproval`, so changing the bytes invalidates it. `approve` and direct manifest edits are `force_ask` in `hitl-gate.py`, so an agent can't approve its own output.
5. **Check C2PA presence only, and fail closed for `origin: ai`.** Each model's `c2paEmbedded` value is set by a human-approved probe in Task 0. `"unverified"` never ships. If the API turns out not to embed C2PA, the gate still catches stripping by comparing against `atIngest`.

## Alternatives Considered
1. **Ship our own Gemini client script.** Pros: one-step flow. Cons: secrets inside the plugin, timeout and retry logic to maintain, duplicates the official plugin. Rejected (A1).
2. **Full C2PA signature validation via `c2pa-node`.** Pros: tamper-evident. Cons: a native/third-party dependency that needs licence and CVE review; heavy for a gate. Deferred.
3. **Fold this into `cf-design-tokens`.** Pros: keeps 20 skills. Cons: mixes the asset lifecycle with token compilation; that skill is already crowded by v3.3.0 (DESIGN.md). Rejected (user D1).
4. **Ratio tolerance (±1%) for dimensions.** Rejected. Real output differs by up to 0.8%, so a tolerance either hides crops or produces false positives.

## Consequences
- **Positive:**
  - Images are reproducible and auditable.
  - Provenance is checked continuously, and sign-off can't be faked.
  - The Academy and the Factory share one rule file, so they teach and enforce the same rules.
- **Negative / trade-offs:**
  - The capabilities file needs periodic re-checking against Google's docs.
  - Presence-only C2PA can be spoofed by someone who injects a fake marker. That's accepted, because the threat model is accidental stripping, not active forgery.
  - Re-ingesting changed bytes forces a new sign-off.
- **Follow-up actions:**
  - Task 0 probe results (per-model `c2paEmbedded`) are appended to this ADR.
  - Optional quarterly read-only `/schedule` loop to diff capabilities against the docs.
  - v3.6.0+: keyframe → Omni/Veo → Lyria pipeline.

## Task 0 Probe Log
_To be filled in: model · format · `readImageInfo().c2pa` · date · operator._
