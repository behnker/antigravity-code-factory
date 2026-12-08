import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { composePrompt, parseArgs, runCli } from "./brief-to-prompt.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const BRIEFS_DIR = path.join(__dirname, "fixtures", "briefs");

describe("brief-to-prompt deterministic goldens (S4)", () => {
  const ops = ["generate", "reference-composite", "edit", "grounded", "typographic"];

  it("produces byte-identical stdout across runs and matches good-*.prompt.golden.txt for all 5 operations", () => {
    for (const op of ops) {
      const rel = `skills/cf-visual-assets/scripts/fixtures/briefs/good-${op}.brief.json`;
      const goldenFile = path.join(BRIEFS_DIR, `good-${op}.prompt.golden.txt`);
      const expectedPrompt = fs.readFileSync(goldenFile, "utf8").trimEnd();

      const run1 = runCli(["--brief", rel, "--root", REPO_ROOT, "--json"]);
      const run2 = runCli(["--brief", rel, "--root", REPO_ROOT, "--json"]);
      assert.equal(run1.exitCode, 0, `good-${op} failed: ${run1.stderr}`);
      assert.equal(run1.stdout, run2.stdout, `Non-deterministic stdout for good-${op}`);

      const parsed = JSON.parse(run1.stdout);
      assert.equal(parsed.prompt, expectedPrompt, `Prompt golden mismatch for good-${op}`);
      assert.equal(parsed.promptSha256.length, 64);
      assert.equal(parsed.argv[0], "gemini-api");
      assert.equal(parsed.argv[1], "image");
      assert.equal(parsed.argv[2], "--stdin");
      assert.equal(parsed.argv.at(-2), "-o");
      assert.equal(parsed.argv.at(-1), "json");

      if (op === "edit") {
        assert.ok(parsed.argv.includes("-i"));
      }
      if (op === "reference-composite") {
        assert.equal(parsed.argv.filter((a) => a === "-i").length, 2);
      }
    }
  });

  it("handles styleFromTokens, --out-dir, trailing punctuation, and unknown BCP-47 fallback", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-b2p-"));
    try {
      const tokens = {
        semantic: {
          color: {
            background: { $value: "#FAF2E6" },
            primary: { $value: "#0F5E57" },
          },
        },
        dark: {
          semantic: {
            color: {
              background: { $value: "#140F0D" },
            },
          },
        },
      };
      fs.mkdirSync(path.join(tmp, "design"), { recursive: true });
      fs.writeFileSync(path.join(tmp, "design", "tokens.json"), JSON.stringify(tokens));

      const brief = JSON.parse(fs.readFileSync(path.join(BRIEFS_DIR, "good-generate.brief.json"), "utf8"));
      brief.styleFromTokens = true;
      brief.intent.subject = "a frosted glass prism!";
      brief.localize = ["xx"];
      brief.tags = ["hero", "localized-copy"];
      fs.writeFileSync(path.join(tmp, "styled.brief.json"), JSON.stringify(brief));

      const res = runCli([
        "--brief",
        "styled.brief.json",
        "--tokens",
        "design/tokens.json",
        "--mode",
        "dark",
        "--out-dir",
        "design/prompts",
        "--root",
        tmp,
      ]);
      assert.equal(res.exitCode, 0, res.stderr);
      const parsed = JSON.parse(res.stdout);
      assert.ok(parsed.prompt.includes("a frosted glass prism!"));
      assert.ok(!parsed.prompt.includes(".."));
      assert.ok(parsed.prompt.includes("Color palette anchored on background #140F0D, primary #0F5E57."));
      assert.ok(parsed.prompt.includes("Then translate the text into xx."));

      const written = fs.readFileSync(path.join(tmp, "design", "prompts", `${brief.id}.prompt.txt`), "utf8");
      assert.equal(written, `${parsed.prompt}\n`);

      // Direct composePrompt test with unplaced text item
      const minimal = {
        ...brief,
        styleFromTokens: false,
        localize: undefined,
        text: [{ content: "HELLO", font: "Inter Bold", language: "en" }],
      };
      const direct = composePrompt(minimal);
      assert.ok(direct.prompt.includes('Render the text "HELLO" in Inter Bold.'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("blocks on lint errors (exit 1), allows lint warnings (exit 0), and exits 2 on config errors", () => {
    const errRes = runCli([
      "--brief",
      "skills/cf-visual-assets/scripts/fixtures/briefs/bad-unknown-model.brief.json",
      "--root",
      REPO_ROOT,
      "--json",
    ]);
    assert.equal(errRes.exitCode, 1);
    assert.equal(JSON.parse(errRes.stdout).code, "BRIEF_LINT_FAILED");

    const warnRes = runCli([
      "--brief",
      "skills/cf-visual-assets/scripts/fixtures/briefs/bad-weak-verb.brief.json",
      "--root",
      REPO_ROOT,
      "--json",
    ]);
    assert.equal(warnRes.exitCode, 0);

    assert.equal(parseArgs(["-b", "a.json", "-t", "t.json", "-m", "dark", "-o", "out", "-r", ".", "--json"]).mode, "dark");
    assert.equal(runCli(["--help"]).exitCode, 0);
    assert.equal(runCli([]).exitCode, 2);
    assert.equal(runCli(["--unknown"]).exitCode, 2);
    assert.equal(runCli(["--brief"]).exitCode, 2);
    assert.equal(runCli(["--brief", "a.json", "--mode", "bad"]).exitCode, 2);
    assert.equal(runCli(["--brief", "a.json", "--root", "/nonexistent-cf-va-root"]).exitCode, 2);
    assert.equal(
      runCli(["--brief", "skills/cf-visual-assets/scripts/fixtures/briefs", "--root", REPO_ROOT, "--json"]).exitCode,
      2
    );
  });
});

describe("Security invariant: zero exec / network imports in cf-visual-assets scripts", () => {
  it("contains zero child_process, node:http, node:https, or fetch( calls in non-test scripts", () => {
    const forbidden = /child_process|node:http|node:https|fetch\(/;
    const files = fs
      .readdirSync(__dirname)
      .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))
      .sort();
    assert.ok(files.length >= 4);
    for (const file of files) {
      const content = fs.readFileSync(path.join(__dirname, file), "utf8");
      assert.equal(
        forbidden.test(content),
        false,
        `Forbidden exec/network pattern found in skills/cf-visual-assets/scripts/${file}`
      );
    }
  });
});
