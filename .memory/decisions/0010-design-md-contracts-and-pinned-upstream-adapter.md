# ADR-0010: DESIGN.md Design Contracts via a Pinned Upstream Adapter

**Status:** Proposed (becomes Accepted when `plans/design-md-integration-spec.md` is locked)
**Date:** 2026-12-06

## Context
`google-labs-code/design.md` (Apache-2.0) defines a format for design files that both agents and humans can read, and ships `@google/design.md` (lint, diff, export, plus a programmatic `lint()` that returns the parsed model, including unknown keys and document sections). Code Factory needs (a) a place for design reasoning, (b) a design-regression gate, and (c) contrast checking for translucent surfaces. Upstream doesn't do (c): it scores alpha fills at 1.00:1 because it ignores the backdrop. The plugin must stay free of runtime dependencies.

## Decision
1. Use DESIGN.md as the human-authored design contract. Bridge it into our existing three-layer `tokens.json`, so all current checks keep running.
2. Use upstream for parsing, lint, diff and export. Don't reimplement it. Reach it through `designmd-adapter.mjs`, which imports from a **user-scoped cache outside the repo**: exact version 0.4.0, committed `package-lock.json`, `npm ci --ignore-scripts`, an integrity check, and an audit at setup. Setup is human-approved and is never run automatically by hooks.
3. Add Code Factory concepts as `x-cf-*` front-matter keys (`backdrop`, `elevation`, `semantic`, `dark`). They stay valid DESIGN.md because upstream keeps unknown keys.
4. Build blended (composite) contrast checking, prose-literal lint and the skills-lock verifier ourselves.

## Alternatives Considered
- **Reimplement the parser:** rejected. It means a YAML dependency or a fragile hand-rolled parser, and it would drift from the spec.
- **Use `npx` on every call:** rejected. It hits the network at runtime and its transitive dependency ranges aren't pinned.
- **Add as an `academy/` or plugin dependency:** rejected. It breaks the plugin's zero-dependency rule.
- **New `cf-design-md` skill:** rejected. It would break the 20/20 traceability count and add context cost; extending `cf-design-tokens` is enough.

## Consequences
- **+** Deterministic design oracles (bridge `--check`, composite contrast, diff verdict) in Stage 4.
- **+** Upstream spec churn is contained in one adapter file (the spec is alpha and pre-1.0).
- **−** Users must run a one-time approved `setup`. Without it, DESIGN.md features exit 2 with guidance; existing flows are unaffected.
- **−** Upstream 0.x breaking changes need a deliberate pin bump, with re-verified integrity, audit and golden tests.
