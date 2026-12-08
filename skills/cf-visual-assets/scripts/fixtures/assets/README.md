# Visual Asset Audit Fixtures (Synthetic, Generated at Test Time)

No binary image blobs are committed to this directory.

The test suite in `../audit-visual-assets.test.mjs` synthesizes minimal, valid PNG, JPEG, and WebP byte buffers inside temporary directories during `before()` hooks to verify:

- **S5 (`clean`):** Approved AI hero (with C2PA), non-Human-Lit AI inline asset (with C2PA), human-authored asset, stock-licensed asset, and decorative asset with empty alt (`""`).
- **S6 failure trees:**
  - `stripped-c2pa/` → `C2PA_MISSING`
  - `unapproved-hero/` → `APPROVAL_REQUIRED`
  - `dim-mismatch/` → `DIMENSION_MISMATCH`
  - `hash-drift/` → `HASH_MISMATCH`
  - `unmanifested/` → `UNMANIFESTED_ASSET`
  - `missing-alt/` → `MISSING_ALT`
  - `stock-no-license/` → `LICENSE_MISSING`
- Additional edge cases: `C2PA_POLICY_UNVERIFIED`, `BRIEF_MISSING`, `BRIEF_HASH_MISMATCH`, `DECORATIVE_ALT_NOT_EMPTY`, `MANIFEST_FILE_MISSING`, `SIZE_BUDGET_EXCEEDED` (warning vs `--strict` error), `NO_ASSETS`, `SCAN_LIMIT`, `renderWidth`/`renderHeight` > 1% drift, and path confinement (`PATH_OUTSIDE_ROOT`).
