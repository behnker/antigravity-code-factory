<!-- vendored-from: google-labs-code/design.md@db977b3c1d1f309269f43d5d17ae828d54bd6ae3:.agents/skills/tdd/SKILL.md | license: Apache-2.0 | adapted: 2026-12-06 -->

> **Adapted for Code Factory:** On-demand reference for `cf-eval` (not a skill; no front matter). Upstream is a Red-Green-Refactor *authoring* workflow. Here it's reframed as a **trajectory oracle** that a decoupled reviewer (`cf-reviewer` / `cf-eval`) uses to grade *how* a change got to green. Changes: added an evidence-ordering rule (the red-run log must come before the green-run log), the **assertion-tamper check** (Addendum A4 of `plans/design-md-integration-spec.md`), and a verdict mapping onto the [eval rubric](./eval-rubric.md). Licensed under Apache-2.0; see the upstream `LICENSE`.

# TDD Red → Green Evidence (Trajectory Oracle)

A green test suite proves nothing on its own. The trajectory has to show that the test **failed for the right reason before** the implementation made it pass, and that nobody changed the oracle to get there.

## 1. The Cycle the Builder Must Follow (upstream discipline)
1. **Red:** write **one** test for the next small behavior and run it. It must fail, and the failure must come from the missing logic (e.g. `ReferenceError: add is not defined`, an assertion diff), **not** a config, import-path or syntax error.
2. **Green:** write the minimal implementation that passes it, then run the suite. Everything must be green.
3. **Refactor:** clean up while staying green. Re-run after every change, and revert any refactor that turns a test red.
- **No horizontal splurging:** loop write 1 test → see it fail → write 1 fix → see it pass. Don't batch-write a dozen tests and then the code.
- **Backpressure:** strong types plus automated assertions stop the agent from guessing at solutions.
- **Integrity:** never modify an existing test to make a failing implementation pass. A test only changes when the **requirement** changes.

## 2. Evidence the Reviewer Checks (trajectory oracle)
Use the builder's tool-call log / transcript, `git diff`, and the `.memory/` trail.

| # | Check | PASS when | Result if missing |
|---|---|---|---|
| E1 | **Red-run evidence exists** | A test-run log shows the new/changed test **failing** with a behavior-related message | `WARN` (`FAIL` for bug fixes: a regression test that never went red proves nothing) |
| E2 | **Ordering** | Red-run timestamp/turn index **comes before** the green-run log for the same test ID, and the implementation edit falls between them | `FAIL`: a green-first or green-only trajectory can't show the test checks anything |
| E3 | **Right reason** | The red failure isn't `SyntaxError`, `Cannot find module`, a fixture-path error or a timeout | `WARN`: re-run red against the real missing behavior |
| E4 | **Green is the full suite** | The final run covers the whole affected suite, not just `-t <one test>` | `WARN` |
| E5 | **No skipped oracle** | No new `it.skip` / `describe.skip` / `xit` / `@unittest.skip` / `test.todo` covering the changed code | `FAIL` (rubric: Deterministic Tests) |
| E6 | **Assertion-tamper check (A4)** | See §3 | `FAIL` unless justified |

## 3. Assertion-Tamper Check (A4)
**Rule:** `FAIL` any turn whose diff **edits existing test assertions** in the **same diff** as the production code they cover, **unless** an ADR (`.memory/decisions/NNNN-*.md`) or a locked spec change (`plans/<feature>-spec.md`) in the same change set justifies the new expected behavior.

**What counts as an edited assertion** (modified or deleted lines in a test file, *not* newly added tests):
- JS/TS: `expect(`, `.toBe(`, `.toEqual(`, `.toStrictEqual(`, `.toMatch`, `.toThrow`, `.toHaveBeenCalled`, `assert.`/`assert(`
- Python: `assert `, `self.assert*`, `pytest.raises`
- Snapshot / golden files: `__snapshots__/*.snap`, `*.golden.json`, `fixtures/*golden*` (e.g. `composite-golden.json`)
- Loosened thresholds: a numeric literal next to an assertion moving in the permissive direction (`4.5` → `3.0`, `toBeLessThan(100)` → `toBeLessThan(1000)`)

**Detection recipe (reviewer, read-only):**
```bash
git diff --name-only <base>...HEAD | rg '(\.test\.|\.spec\.|/test_|__snapshots__|golden)'   # test files touched
git diff -U0 <base>...HEAD -- '*test*' '*spec*' '*__snapshots__*' '*golden*' \
  | rg '^-\s*.*(expect\(|assert|toBe|toEqual|toMatch|toThrow|pytest\.raises)'                 # removed/changed assertion lines
git diff --name-only <base>...HEAD | rg '^(\.memory/decisions/|plans/.*-spec\.md)'            # justification present?
```
A `-` line from the second command, together with production-code edits in the same diff and **no** hit from the third command, means `FAIL`. Cite each `file:line` in the verdict.

**Not a tamper:** adding new assertions or new test cases; renaming or moving a test with its assertions unchanged (the diff shows the same assertion text on both `-` and `+`); tightening an assertion (strictly stricter expectation); spec-mandated "must stay unchanged" files staying byte-identical (e.g. `tokens.test.mjs` in the DESIGN.md spec).

## 4. Verdict Mapping
- Any E2, E5 or E6 `FAIL` → **Trajectory = FAIL** → overall `BLOCK` (oracle violation, per the [eval rubric](./eval-rubric.md) "Oracle Honesty" rows).
- Only E1/E3/E4 `WARN` → **Trajectory = WARN** → `REVISE` if the change is a bug fix, otherwise note it in `.memory/qa-report.md`.
- Every E1–E6 check passes → this oracle contributes `PASS`.
