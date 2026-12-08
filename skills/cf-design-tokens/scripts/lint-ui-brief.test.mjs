import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BriefConfigError,
  MAX_BRIEF_BYTES,
  buildPaletteFromTokens,
  lintBriefContent,
  lintBriefFile,
  parseArgs,
} from "./lint-ui-brief.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LINT_SCRIPT = path.join(__dirname, "lint-ui-brief.mjs");
const TEMPLATE_PATH = path.resolve(__dirname, "../resources/tokens.template.json");

const VALID_BRIEF = `# Feature Brief: Workspace Dashboard

## Platform
Web application (Next.js App Router, Tailwind CSS v4).

## Page Structure
- Header navigation bar with workspace switcher
- Main content canvas with project cards and activity table
- Footer with schema links

## Visual Style & Tokens
Reference semantic tokens from [DESIGN.md](DESIGN.md#Colors) and \`design/tokens.json\`:
- Background: \`semantic.color.background\`
- Primary action: \`semantic.color.primary\` with \`semantic.color.primary-foreground\`
- Text hierarchy: \`semantic.text.heading\`, \`semantic.text.body\`, \`semantic.text.sm\`

## States
- **Loading:** Skeleton cards with pre-allocated dimensions to prevent CLS.
- **Error:** Alert banner with actionable retry button.
- **Empty:** Helpful onboarding callout with create-project action.

## Accessibility
- WCAG 2.1 AA contrast (>= 4.5:1) verified via token compiler
- Keyboard navigation with explicit \`:focus-visible\` ring
- Explicit \`<label>\` elements and \`aria-describedby\` error hints; 44px minimum tap targets

## Responsive Viewports
- 375px: single-column stacked layout
- 768px: two-column grid
- 1440px: full workspace layout with sidebar

## Selectors (\`data-testid\`)
- \`data-testid="workspace-grid"\`
- \`data-testid="create-project-cta"\`
- \`data-testid="retry-projects-btn"\`

Jump back to [Page Structure](#page-structure) or see [Colors](#abc).
`;

const VALID_EDIT_BRIEF = `${VALID_BRIEF}
## Scope
Targeted edit: apply only the specified change and preserve all unrelated layout, tokens, and behaviour.
`;

function makeTmpDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

test("valid UI brief passes create mode (and ignores markdown #anchors and fenced code blocks)", () => {
  const withFence = `${VALID_BRIEF}
\`\`\`css
/* Example code fence should not be flagged as brief prose */
.example { color: #ff00ff; background: rgba(1, 2, 3, 0.4); }
\`\`\`
`;
  const res = lintBriefContent(withFence, { mode: "create" });
  assert.equal(res.passed, true);
  assert.deepEqual(res.findings, []);
});

test("missing required sections fail with explicit rule IDs", () => {
  const empty = "# Minimal Brief\n\nJust build a cool page.\n";
  const res = lintBriefContent(empty);
  assert.equal(res.passed, false);
  const ids = res.findings.map((f) => f.id);
  assert.deepEqual(ids, [
    "BRIEF_MISSING_PLATFORM",
    "BRIEF_MISSING_STRUCTURE",
    "BRIEF_MISSING_STATES",
    "BRIEF_MISSING_ACCESSIBILITY",
    "BRIEF_MISSING_VIEWPORTS",
    "BRIEF_MISSING_TESTIDS",
  ]);
});

test("partial states and partial viewports report specific omissions", () => {
  const partialStates = VALID_BRIEF.replace(/-\s+\*\*Error:\*\*.*\n/, "").replace(/-\s+\*\*Empty:\*\*.*\n/, "");
  const rStates = lintBriefContent(partialStates);
  assert.equal(rStates.passed, false);
  assert.equal(rStates.findings.length, 1);
  assert.equal(rStates.findings[0].id, "BRIEF_MISSING_STATES");
  assert.match(rStates.findings[0].message, /Error, Empty/);

  const partialViewports = VALID_BRIEF.replace("768px", "800px").replace("1440px", "1280px");
  const rVp = lintBriefContent(partialViewports);
  assert.equal(rVp.passed, false);
  assert.equal(rVp.findings.length, 1);
  assert.equal(rVp.findings[0].id, "BRIEF_MISSING_VIEWPORTS");
  assert.match(rVp.findings[0].message, /768px, 1440px/);
});

test("raw color literals fail without --tokens and distinguish OFF_PALETTE_COLOR vs RAW_COLOR_LITERAL with --tokens", () => {
  const tokens = JSON.parse(fs.readFileSync(TEMPLATE_PATH, "utf8"));
  const palette = buildPaletteFromTokens(tokens);

  // Brief with both an in-palette color (#2B4FD8) and off-palette colors (#FF00FF, rgba(12, 34, 56, 0.5), #f0a)
  const briefWithColors = `${VALID_BRIEF}
Use primary (#2B4FD8) and highlight #FF00FF with overlay rgba(12, 34, 56, 0.5) and #f0a.
`;

  // Without palette -> all 4 flagged as RAW_COLOR_LITERAL
  const noTokensRes = lintBriefContent(briefWithColors);
  assert.equal(noTokensRes.passed, false);
  assert.equal(noTokensRes.findings.length, 4);
  assert.ok(noTokensRes.findings.every((f) => f.id === "RAW_COLOR_LITERAL"));
  assert.ok(noTokensRes.findings.every((f) => Number.isInteger(f.line) && f.line > 0));

  // With palette -> #2B4FD8 is RAW_COLOR_LITERAL (suggesting token name), others are OFF_PALETTE_COLOR
  const withTokensRes = lintBriefContent(briefWithColors, { palette });
  assert.equal(withTokensRes.passed, false);
  assert.deepEqual(
    withTokensRes.findings.map((f) => [f.id, f.literal]),
    [
      ["RAW_COLOR_LITERAL", "#2B4FD8"],
      ["OFF_PALETTE_COLOR", "#FF00FF"],
      ["OFF_PALETTE_COLOR", "rgba(12, 34, 56, 0.5)"],
      ["OFF_PALETTE_COLOR", "#f0a"],
    ]
  );
  assert.match(withTokensRes.findings[0].message, /primitive\.color\.brand\.600|semantic\.color\.primary/);
});

test("--mode edit requires targeted-edit scope clause (accepting both British and American spelling)", () => {
  const missingClause = lintBriefContent(VALID_BRIEF, { mode: "edit" });
  assert.equal(missingClause.passed, false);
  assert.deepEqual(missingClause.findings.map((f) => f.id), ["BRIEF_MISSING_EDIT_SCOPE"]);

  const british = lintBriefContent(VALID_EDIT_BRIEF, { mode: "edit" });
  assert.equal(british.passed, true);

  const american = lintBriefContent(VALID_EDIT_BRIEF.replace("behaviour", "behavior"), { mode: "edit" });
  assert.equal(american.passed, true);
});

test("CLI subprocess: exit codes 0 (PASS), 1 (FAIL), 2 (CONFIG_ERROR), --json shape, path confinement, and 256 KB cap", () => {
  const cwd = makeTmpDir("cf-brief-cwd-");
  const outside = makeTmpDir("cf-brief-out-");
  try {
    fs.writeFileSync(path.join(cwd, "valid.md"), VALID_BRIEF, "utf8");
    fs.writeFileSync(path.join(cwd, "edit.md"), VALID_EDIT_BRIEF, "utf8");
    fs.writeFileSync(path.join(cwd, "off-palette.md"), `${VALID_BRIEF}\nAccent: #123456\n`, "utf8");
    fs.copyFileSync(TEMPLATE_PATH, path.join(cwd, "tokens.json"));
    fs.writeFileSync(path.join(cwd, "bad-tokens.json"), "{not-json", "utf8");
    fs.writeFileSync(path.join(outside, "secret.md"), VALID_BRIEF, "utf8");
    fs.symlinkSync(path.join(outside, "secret.md"), path.join(cwd, "escape.md"));
    fs.writeFileSync(path.join(cwd, "huge.md"), "a".repeat(MAX_BRIEF_BYTES + 1), "utf8");

    // 1. Valid brief + tokens -> exit 0, clean JSON shape
    const rPass = spawnSync(
      process.execPath,
      [LINT_SCRIPT, "--file", "valid.md", "--tokens", "tokens.json", "--json"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(rPass.status, 0, rPass.stderr);
    const jPass = JSON.parse(rPass.stdout);
    assert.deepEqual(jPass, {
      status: "PASS",
      file: "valid.md",
      mode: "create",
      tokens: "tokens.json",
      errors: 0,
      findings: [],
    });

    // 2. Off-palette color -> exit 1 + OFF_PALETTE_COLOR in --json
    const rFail = spawnSync(
      process.execPath,
      [LINT_SCRIPT, "--file", "off-palette.md", "--tokens", "tokens.json", "--json"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(rFail.status, 1);
    const jFail = JSON.parse(rFail.stdout);
    assert.equal(jFail.status, "FAIL");
    assert.equal(jFail.errors, 1);
    assert.equal(jFail.findings[0].id, "OFF_PALETTE_COLOR");

    // 3. --mode edit missing clause -> exit 1; present -> exit 0
    const rEditFail = spawnSync(process.execPath, [LINT_SCRIPT, "--file", "valid.md", "--mode", "edit"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(rEditFail.status, 1);
    assert.match(rEditFail.stderr, /BRIEF_MISSING_EDIT_SCOPE/);

    const rEditPass = spawnSync(process.execPath, [LINT_SCRIPT, "--file", "edit.md", "--mode", "edit"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(rEditPass.status, 0, rEditPass.stderr);

    // 4. Path outside cwd -> exit 2
    const rOutside = spawnSync(process.execPath, [LINT_SCRIPT, "--file", path.join(outside, "secret.md")], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(rOutside.status, 2);
    assert.match(rOutside.stderr, /PATH_OUTSIDE_WORKSPACE/);

    // 5. Symlink escape -> exit 2
    const rSymlink = spawnSync(process.execPath, [LINT_SCRIPT, "--file", "escape.md"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(rSymlink.status, 2);
    assert.match(rSymlink.stderr, /PATH_OUTSIDE_WORKSPACE/);

    // 6. File > 256 KB -> exit 2
    const rHuge = spawnSync(process.execPath, [LINT_SCRIPT, "--file", "huge.md"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(rHuge.status, 2);
    assert.match(rHuge.stderr, /FILE_TOO_LARGE/);

    // 7. Malformed tokens.json -> exit 2
    const rBadTokens = spawnSync(
      process.execPath,
      [LINT_SCRIPT, "--file", "valid.md", "--tokens", "bad-tokens.json"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(rBadTokens.status, 2);
    assert.match(rBadTokens.stderr, /TOKENS_INVALID/);

    // 8. Unknown flag / invalid --mode / missing --file -> exit 2
    assert.equal(spawnSync(process.execPath, [LINT_SCRIPT, "--unknown"], { cwd, encoding: "utf8" }).status, 2);
    assert.equal(
      spawnSync(process.execPath, [LINT_SCRIPT, "--file", "valid.md", "--mode", "delete"], { cwd, encoding: "utf8" })
        .status,
      2
    );
    assert.equal(spawnSync(process.execPath, [LINT_SCRIPT], { cwd, encoding: "utf8" }).status, 2);

    // 9. --help -> exit 0; symlinked script executes via realpath isDirectExecution
    const symlinkScript = path.join(cwd, "link-lint.mjs");
    fs.symlinkSync(LINT_SCRIPT, symlinkScript);
    const rHelp = spawnSync(process.execPath, [symlinkScript, "--help"], { cwd, encoding: "utf8" });
    assert.equal(rHelp.status, 0);
    assert.match(rHelp.stdout, /Usage: node lint-ui-brief\.mjs/);

    // 10. Programmatic API rejects prototype pollution in tokens and invalid args
    assert.throws(() => parseArgs(["--file"]), BriefConfigError);
    assert.throws(() => buildPaletteFromTokens(JSON.parse('{"__proto__":{"a":1}}')), BriefConfigError);
    assert.equal(lintBriefFile({ file: "valid.md", cwd }).status, "PASS");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("B2 regression: both §3 create and §4 edit templates in ui-brief.md pass lintBriefContent", () => {
  const uiBriefPath = path.resolve(__dirname, "../../cf-website-factory/references/ui-brief.md");
  const doc = fs.readFileSync(uiBriefPath, "utf8");
  const blocks = [...doc.matchAll(/```markdown\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 2, "Expected exactly 2 markdown template blocks (§3 create and §4 edit) in ui-brief.md");

  const createRes = lintBriefContent(blocks[0], { mode: "create" });
  assert.equal(createRes.passed, true, JSON.stringify(createRes.findings));
  assert.deepEqual(createRes.findings, []);

  const editRes = lintBriefContent(blocks[1], { mode: "edit" });
  assert.equal(editRes.passed, true, JSON.stringify(editRes.findings));
  assert.deepEqual(editRes.findings, []);
});
