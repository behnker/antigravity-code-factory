import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCapabilities, loadLintRules } from "./brief-schema.mjs";
import { lintBriefObject, lintFreeText, parseArgs, runCli } from "./lint-image-brief.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const GOLDEN_PATH = path.join(__dirname, "fixtures", "brief-lint-golden.json");
const BRIEFS_DIR = path.join(__dirname, "fixtures", "briefs");

const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, "utf8"));
const rulesDoc = loadLintRules();
const caps = loadCapabilities();

describe("lintFreeText golden parity (brief-lint-golden.json#freeTextCases)", () => {
  it("matches every freeTextCase identically", () => {
    for (const tc of golden.freeTextCases) {
      const findings = lintFreeText(tc.text, rulesDoc);
      const codes = findings.map((f) => f.code);
      assert.deepEqual(codes, tc.expectedCodes, `Mismatch for freeTextCase "${tc.id}"`);
    }
  });

  it("returns empty findings for empty or non-string input and handles punctuation-only lead text", () => {
    assert.deepEqual(lintFreeText("", rulesDoc), []);
    assert.deepEqual(lintFreeText("   ", rulesDoc), []);
    assert.deepEqual(lintFreeText(null, rulesDoc), []);
    const punctOnly = lintFreeText("12345 studio light", rulesDoc);
    assert.deepEqual(punctOnly.map((f) => f.code), ["WEAK_LEAD_VERB"]);
  });
});

describe("lint-image-brief fixtures (S2 & S3)", () => {
  it("passes all 5 good-*.brief.json fixtures with zero findings both normal and --strict", () => {
    const goodFiles = fs
      .readdirSync(BRIEFS_DIR)
      .filter((f) => f.startsWith("good-") && f.endsWith(".brief.json"))
      .sort();
    assert.equal(goodFiles.length, 5);

    for (const fname of goodFiles) {
      const rel = `skills/cf-visual-assets/scripts/fixtures/briefs/${fname}`;
      const normal = runCli(["--brief", rel, "--root", REPO_ROOT, "--json"]);
      assert.equal(normal.exitCode, 0, `${fname} failed normal lint: ${normal.stdout}`);
      assert.deepEqual(JSON.parse(normal.stdout).findings, []);

      const strict = runCli(["--brief", rel, "--strict", "--root", REPO_ROOT, "--json"]);
      assert.equal(strict.exitCode, 0, `${fname} failed --strict lint: ${strict.stdout}`);
      assert.deepEqual(JSON.parse(strict.stdout).findings, []);
    }
  });

  it("matches every bad-*.brief.json fixture in brief-lint-golden.json#fixtureCases", () => {
    for (const [fname, expectedCodes] of Object.entries(golden.fixtureCases)) {
      const rel = `skills/cf-visual-assets/scripts/fixtures/briefs/${fname}`;
      // Under --strict, both error and warning fixtures must exit 1 with exact expected codes
      const strictRes = runCli(["--brief", rel, "--strict", "--root", REPO_ROOT, "--json"]);
      assert.equal(strictRes.exitCode, 1, `Expected exit 1 (--strict) for ${fname}`);
      const parsed = JSON.parse(strictRes.stdout);
      const actualCodes = parsed.findings.map((f) => f.code);
      assert.deepEqual(actualCodes, expectedCodes, `Code mismatch for ${fname}`);
      assert.equal(parsed.verdict, "FAIL");

      // Under non-strict mode, warnings exit 0 while errors exit 1
      const normalRes = runCli(["--brief", rel, "--root", REPO_ROOT, "--json"]);
      const normalParsed = JSON.parse(normalRes.stdout);
      assert.deepEqual(normalParsed.findings.map((f) => f.code), expectedCodes);
      if (normalParsed.counts.errors > 0) {
        assert.equal(normalRes.exitCode, 1);
      } else {
        assert.equal(normalRes.exitCode, 0);
        assert.ok(normalParsed.counts.warnings > 0);
      }
    }
  });

  it("never flags NEGATIVE_FRAMING on edit.change[] while still flagging creativeDirection fields and materials", () => {
    const editBrief = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-edit.brief.json"), "utf8"));
    editBrief.change = ["do not keep the clutter; remove the shadow without changing the prism"];
    const editRes = lintBriefObject(editBrief, { caps, rulesDoc, rootDir: REPO_ROOT });
    assert.equal(editRes.ok, true);
    assert.deepEqual(editRes.findings, []);

    const cdBrief = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-generate.brief.json"), "utf8"));
    cdBrief.creativeDirection.lighting = "soft light without harsh shadows";
    cdBrief.creativeDirection.materials = ["4k glass, steel, wood, stone"];
    const cdRes = lintBriefObject(cdBrief, { caps, rulesDoc, rootDir: REPO_ROOT });
    const codes = cdRes.findings.map((f) => f.code);
    assert.ok(codes.includes("NEGATIVE_FRAMING"));
    assert.ok(codes.includes("QUALITY_TAG_ONLY"));
    assert.ok(codes.includes("TAG_SOUP"));
  });
});

describe("lint-image-brief ReDoS timing, CLI flags & error handling", () => {
  it("completes linting on 10 KB adversarial strings in < 50 ms", () => {
    const adversarial = [
      `Create ${"reads ".repeat(1100)}${" ".repeat(4000)}a`,
      `Photograph ${"a, ".repeat(3500)}b`,
      `Render ${"hyper".repeat(2000)}realistic without ${" ".repeat(2000)}glare`,
    ];
    for (const payload of adversarial) {
      assert.ok(payload.length >= 10_000);
      const start = performance.now();
      lintFreeText(payload, rulesDoc);
      const elapsed = performance.now() - start;
      assert.ok(elapsed < 50, `ReDoS check exceeded 50ms: ${elapsed.toFixed(2)}ms`);
    }
  });

  it("supports --dir, --capabilities, plain text output, non-object brief, and fallback leadVerbs", () => {
    const nonObj = lintBriefObject(null, { caps, rulesDoc, checkRefs: false });
    assert.equal(nonObj.ok, false);
    assert.equal(nonObj.findings[0].code, "BRIEF_SCHEMA_INVALID");

    const customCaps = { ...caps, leadVerbs: [] };
    const goodGen = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-generate.brief.json"), "utf8"));
    const fallbackRes = lintBriefObject(goodGen, { caps: customCaps, rulesDoc, checkRefs: false });
    assert.equal(fallbackRes.ok, true);

    const dirRes = runCli([
      "--dir",
      "skills/cf-visual-assets/scripts/fixtures/briefs",
      "--capabilities",
      "skills/cf-visual-assets/resources/model-capabilities.json",
      "--root",
      REPO_ROOT,
    ]);
    assert.equal(dirRes.exitCode, 1);
    assert.ok(dirRes.stdout.includes("FAIL: Checked"));

    const okPlain = runCli([
      "--brief",
      "skills/cf-visual-assets/scripts/fixtures/briefs/good-generate.brief.json",
      "--root",
      REPO_ROOT,
    ]);
    assert.equal(okPlain.exitCode, 0);
    assert.ok(okPlain.stdout.startsWith("PASS: Checked 1 brief(s)"));
  });

  it("handles CLI config errors, symlink escapes, and subdirectory traversal with ignored dirs", () => {
    assert.equal(parseArgs(["-b", "a.json", "-d", "dir", "-c", "caps.json", "-r", ".", "--strict", "--json"]).strict, true);
    assert.equal(runCli(["--help"]).exitCode, 0);
    assert.equal(runCli([]).exitCode, 2);
    assert.equal(runCli(["--unknown"]).exitCode, 2);
    assert.equal(runCli(["--brief"]).exitCode, 2);
    assert.equal(runCli(["--brief", "a.json", "--root", "/nonexistent-cf-va-root"]).exitCode, 2);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-lint-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-lint-out-"));
    try {
      const subDir = path.join(tmp, "nested");
      const ignoredDir = path.join(tmp, "node_modules");
      fs.mkdirSync(subDir, { recursive: true });
      fs.mkdirSync(ignoredDir, { recursive: true });

      const goodGen = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-generate.brief.json"), "utf8"));
      fs.writeFileSync(path.join(subDir, "ok.brief.json"), JSON.stringify(goodGen));
      fs.writeFileSync(path.join(ignoredDir, "ignored.brief.json"), "{invalid json");

      const dirOk = runCli(["--dir", ".", "--root", tmp, "--json"]);
      assert.equal(dirOk.exitCode, 0);
      assert.equal(JSON.parse(dirOk.stdout).counts.files, 1);

      // Passing a directory to --brief -> exit 2
      assert.equal(runCli(["--brief", "nested", "--root", tmp]).exitCode, 2);
      // Passing a file to --dir -> exit 2
      assert.equal(runCli(["--dir", "nested/ok.brief.json", "--root", tmp, "--json"]).exitCode, 2);

      // Symlink escaping root for baseImage -> exit 2 PATH_OUTSIDE_ROOT
      const secret = path.join(outside, "secret.png");
      fs.writeFileSync(secret, "secret");
      fs.symlinkSync(secret, path.join(tmp, "escape.png"));
      const editEscape = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-edit.brief.json"), "utf8"));
      editEscape.baseImage = "escape.png";
      fs.writeFileSync(path.join(tmp, "escape.brief.json"), JSON.stringify(editEscape));
      const escRes = runCli(["--brief", "escape.brief.json", "--root", tmp, "--json"]);
      assert.equal(escRes.exitCode, 2);
      assert.equal(JSON.parse(escRes.stdout).code, "PATH_OUTSIDE_ROOT");

      // Missing baseImage triggers REFERENCE_NOT_FOUND
      const editMissing = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-edit.brief.json"), "utf8"));
      editMissing.baseImage = "nope.png";
      const missRes = lintBriefObject(editMissing, { caps, rulesDoc, rootDir: tmp });
      assert.deepEqual(missRes.findings.map((f) => f.code), ["REFERENCE_NOT_FOUND"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
