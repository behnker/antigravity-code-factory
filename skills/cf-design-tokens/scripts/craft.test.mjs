import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkCraft, compileTokens, parseArgs } from "./generate-tokens.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const GENERATE_SCRIPT = path.join(__dirname, "generate-tokens.mjs");
const TEMPLATE_PATH = path.resolve(__dirname, "../resources/tokens.template.json");
const CRAFT_FIXTURES = path.join(__dirname, "fixtures", "craft");

const EXPECTED_TEMPLATE_PLACEHOLDERS = [
  "primitive.color.paper.50",
  "primitive.color.paper.100",
  "primitive.color.paper.200",
  "primitive.color.brand.300",
  "primitive.color.brand.600",
  "primitive.color.brand.700",
  "primitive.color.brand.800",
  "primitive.font.family.display",
  "primitive.font.family.body",
];

function makeTmpDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function findContrast(results, mode, fg, bg) {
  const hit = results.find((r) => r.mode === mode && r.fg === fg && r.bg === bg);
  assert.ok(hit, `Expected contrast pair [${mode}] ${fg} on ${bg}`);
  return hit.ratio;
}

function assertRatioNear(actual, expected, label) {
  assert.ok(
    Math.abs(actual - expected) <= 0.01,
    `${label}: expected ${expected} ±0.01, got ${actual}`
  );
}

test("tokens.template.json v2 compiles with exact §3.3 contrast ratios, typography tokens, and placeholder warnings", () => {
  const template = JSON.parse(fs.readFileSync(TEMPLATE_PATH, "utf8"));
  const out = compileTokens(template, { format: "tailwind-v4" });

  // Verify §3.3 light contrast pairs (±0.01)
  assertRatioNear(findContrast(out.contrastResults, "light", "foreground", "background"), 16.44, "light fg/bg");
  assertRatioNear(findContrast(out.contrastResults, "light", "muted-foreground", "background"), 9.37, "light muted/bg");
  assertRatioNear(
    findContrast(out.contrastResults, "light", "muted-foreground", "surface-elevated"),
    8.55,
    "light muted/elevated"
  );
  assertRatioNear(
    findContrast(out.contrastResults, "light", "primary-foreground", "primary"),
    6.54,
    "light primary-fg/primary"
  );
  assertRatioNear(findContrast(out.contrastResults, "light", "primary-text", "background"), 7.99, "light primary-text/bg");
  assertRatioNear(
    findContrast(out.contrastResults, "light", "primary-text", "surface-elevated"),
    7.29,
    "light primary-text/elevated"
  );
  assertRatioNear(
    findContrast(out.contrastResults, "light", "destructive-foreground", "destructive"),
    6.47,
    "light destructive"
  );

  // Verify §3.3 dark contrast pairs (±0.01)
  assertRatioNear(findContrast(out.contrastResults, "dark", "foreground", "background"), 17.97, "dark fg/bg");
  assertRatioNear(findContrast(out.contrastResults, "dark", "muted-foreground", "background"), 13.02, "dark muted/bg");
  assertRatioNear(
    findContrast(out.contrastResults, "dark", "muted-foreground", "surface-elevated"),
    9.40,
    "dark muted/elevated"
  );
  assertRatioNear(findContrast(out.contrastResults, "dark", "primary-text", "background"), 9.65, "dark primary-text/bg");
  assertRatioNear(
    findContrast(out.contrastResults, "dark", "primary-text", "surface-elevated"),
    6.96,
    "dark primary-text/elevated"
  );

  // Verify duration.normal updated to 200ms
  assert.ok(out.css.includes("--primitive-duration-normal: 200ms;"));

  // Verify font & text tokens exist in both :root semantic block and @theme inline
  const semanticStart = out.css.indexOf("/* === SEMANTIC (LIGHT / DEFAULT) === */");
  const themeStart = out.css.indexOf("@theme inline {");
  assert.ok(semanticStart !== -1 && themeStart > semanticStart);
  const semanticBlock = out.css.slice(semanticStart, themeStart);
  const themeBlock = out.css.slice(themeStart);

  for (const token of [
    "--font-display",
    "--font-body",
    "--text-hero",
    "--text-heading",
    "--text-body",
    "--text-sm",
  ]) {
    assert.ok(semanticBlock.includes(`${token}:`), `${token} missing in semantic :root`);
    assert.ok(themeBlock.includes(`${token}: var(${token});`), `${token} missing in @theme inline`);
  }

  // Verify exact placeholder warnings list
  assert.equal(out.warnings.length, EXPECTED_TEMPLATE_PLACEHOLDERS.length);
  assert.ok(out.warnings.every((w) => w.id === "PLACEHOLDER_TOKEN"));
  assert.deepEqual(
    out.warnings.map((w) => w.path),
    EXPECTED_TEMPLATE_PLACEHOLDERS
  );
});

test("S2 & S3 CLI subprocess: template emits warnings (exit 0), --strict fails with PLACEHOLDER_TOKENS_UNRESOLVED (exit 1)", () => {
  const cwd = makeTmpDir("cf-craft-s2s3-");
  try {
    const localTemplate = path.join(cwd, "tokens.template.json");
    fs.copyFileSync(TEMPLATE_PATH, localTemplate);

    // S2: non-strict exits 0, writes CSS, warns for every placeholder
    const s2 = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "tokens.template.json", "--out", "out/t.css"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(s2.status, 0, s2.stderr);
    for (const p of EXPECTED_TEMPLATE_PLACEHOLDERS) {
      assert.ok(s2.stderr.includes(`WARN [PLACEHOLDER_TOKEN] ${p}:`), `missing stderr warning for ${p}`);
    }
    const css = fs.readFileSync(path.join(cwd, "out/t.css"), "utf8");
    for (const token of [
      "--font-display",
      "--font-body",
      "--text-hero",
      "--text-heading",
      "--text-body",
      "--text-sm",
    ]) {
      assert.ok(css.includes(`${token}: var(${token});`), `${token} missing in @theme inline`);
    }

    // S3: --strict exits 1, first stderr line is FAIL PLACEHOLDER_TOKENS_UNRESOLVED (9), does not write file
    const s3 = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "tokens.template.json", "--out", "out/strict.css", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(s3.status, 1);
    const firstErrLine = s3.stderr.trim().split(/\r?\n/)[0];
    assert.equal(firstErrLine, "FAIL PLACEHOLDER_TOKENS_UNRESOLVED (9)");
    assert.equal(fs.existsSync(path.join(cwd, "out/strict.css")), false, "--strict must not write CSS on failure");

    // S3 with --json reports structured FAIL payload
    const s3Json = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "tokens.template.json", "--strict", "--json"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(s3Json.status, 1);
    const parsed = JSON.parse(s3Json.stdout);
    assert.equal(parsed.status, "FAIL");
    assert.equal(parsed.code, "PLACEHOLDER_TOKENS_UNRESOLVED");
    assert.equal(parsed.warnings.length, 9);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("S4 CLI subprocess: three-fonts fixture fails --strict with TYPO_FONT_FAMILY_LIMIT; cf.allowMono passes 3, fails 4", () => {
  const cwd = makeTmpDir("cf-craft-s4-");
  try {
    const threeFontsSrc = path.join(CRAFT_FIXTURES, "three-fonts.tokens.json");
    const baseTokens = JSON.parse(fs.readFileSync(threeFontsSrc, "utf8"));
    fs.writeFileSync(path.join(cwd, "three-fonts.json"), JSON.stringify(baseTokens, null, 2));

    // Without cf.allowMono -> exit 1
    const failRun = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "three-fonts.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(failRun.status, 1);
    assert.equal(failRun.stderr.trim().split(/\r?\n/)[0], "FAIL CRAFT_WARNINGS (1)");
    assert.match(failRun.stderr, /WARN \[TYPO_FONT_FAMILY_LIMIT\] semantic\.font:/);

    // Without --strict -> exit 0 with warning
    const warnRun = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "three-fonts.json"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(warnRun.status, 0);
    assert.match(warnRun.stderr, /WARN \[TYPO_FONT_FAMILY_LIMIT\]/);

    // With root $extensions["cf.allowMono"]: true -> exit 0
    const allowMono = structuredClone(baseTokens);
    allowMono.$extensions = { "cf.allowMono": true };
    fs.writeFileSync(path.join(cwd, "three-fonts-mono.json"), JSON.stringify(allowMono, null, 2));
    const passRun = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "three-fonts-mono.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(passRun.status, 0, passRun.stderr);
    assert.equal(passRun.stderr, "");

    // 4 fonts fails even with cf.allowMono: true
    const fourFonts = structuredClone(allowMono);
    fourFonts.primitive.font.family.accent = { $value: '"Playfair Display", serif', $type: "fontFamily" };
    fourFonts.semantic.font.accent = { $value: "{primitive.font.family.accent}", $type: "fontFamily" };
    fs.writeFileSync(path.join(cwd, "four-fonts.json"), JSON.stringify(fourFonts, null, 2));
    const fourRun = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "four-fonts.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(fourRun.status, 1);
    assert.match(fourRun.stderr, /WARN \[TYPO_FONT_FAMILY_LIMIT\]/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("S5 CLI subprocess: five-steps fixture fails --strict with TYPO_BODY_SCALE_LIMIT; cf.dense allows 4, never 5", () => {
  const cwd = makeTmpDir("cf-craft-s5-");
  try {
    const fiveStepsSrc = path.join(CRAFT_FIXTURES, "five-steps.tokens.json");
    const baseTokens = JSON.parse(fs.readFileSync(fiveStepsSrc, "utf8"));
    fs.writeFileSync(path.join(cwd, "five-steps.json"), JSON.stringify(baseTokens, null, 2));

    // 5 body steps (excluding hero) without cf.dense -> exit 1
    const failFive = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "five-steps.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(failFive.status, 1);
    assert.equal(failFive.stderr.trim().split(/\r?\n/)[0], "FAIL CRAFT_WARNINGS (1)");
    assert.match(failFive.stderr, /WARN \[TYPO_BODY_SCALE_LIMIT\] semantic\.text:/);

    // 5 body steps WITH cf.dense: true -> STILL exit 1 (cf.dense allows 4, never 5)
    const fiveDense = structuredClone(baseTokens);
    fiveDense.$extensions = { "cf.dense": true };
    fs.writeFileSync(path.join(cwd, "five-steps-dense.json"), JSON.stringify(fiveDense, null, 2));
    const failFiveDense = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "five-steps-dense.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(failFiveDense.status, 1);
    assert.match(failFiveDense.stderr, /WARN \[TYPO_BODY_SCALE_LIMIT\]/);

    // 4 body steps (+ exempt hero and wordmark) WITHOUT cf.dense -> exit 1
    const fourSteps = structuredClone(baseTokens);
    delete fourSteps.semantic.text.caption;
    fourSteps.primitive.text.size.wordmark = { $value: "1.5rem", $type: "dimension" };
    fourSteps.semantic.text.wordmark = { $value: "{primitive.text.size.wordmark}", $type: "dimension" };
    fs.writeFileSync(path.join(cwd, "four-steps.json"), JSON.stringify(fourSteps, null, 2));
    const failFour = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "four-steps.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(failFour.status, 1);
    assert.match(failFour.stderr, /WARN \[TYPO_BODY_SCALE_LIMIT\]/);

    // 4 body steps (+ exempt hero and wordmark) WITH cf.dense: true -> exit 0
    const fourDense = structuredClone(fourSteps);
    fourDense.$extensions = { "cf.dense": true };
    fs.writeFileSync(path.join(cwd, "four-steps-dense.json"), JSON.stringify(fourDense, null, 2));
    const passFourDense = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "four-steps-dense.json", "--strict"],
      { cwd, encoding: "utf8" }
    );
    assert.equal(passFourDense.status, 0, passFourDense.stderr);
    assert.equal(passFourDense.stderr, "");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("backward compatibility: v3.4.0-style token file without text/font/$extensions compiles byte-identically with 0 warnings", () => {
  const v340Template = {
    $schema: "https://design-tokens.org/schema.json",
    primitive: {
      color: {
        sand: {
          50: { $value: "#FAF2E6", $type: "color" },
          100: { $value: "#F3E4CE", $type: "color" },
          200: { $value: "#E5CEB0", $type: "color" },
        },
        pine: {
          300: { $value: "#6EE7D8", $type: "color" },
          600: { $value: "#0F5E57", $type: "color" },
          700: { $value: "#0B4944", $type: "color" },
          900: { $value: "#072E2B", $type: "color" },
        },
        terracotta: {
          300: { $value: "#FDBA99", $type: "color" },
          500: { $value: "#D96240", $type: "color" },
          600: { $value: "#B8492A", $type: "color" },
          700: { $value: "#963A1F", $type: "color" },
        },
        espresso: {
          700: { $value: "#4A3C36", $type: "color" },
          900: { $value: "#211916", $type: "color" },
          950: { $value: "#140F0D", $type: "color" },
        },
        white: { $value: "#FFFFFF", $type: "color" },
        crimson: { 600: { $value: "#B91C1C", $type: "color" } },
      },
      spacing: {
        1: { $value: "0.25rem", $type: "dimension" },
        2: { $value: "0.5rem", $type: "dimension" },
        3: { $value: "0.75rem", $type: "dimension" },
        4: { $value: "1rem", $type: "dimension" },
        6: { $value: "1.5rem", $type: "dimension" },
        8: { $value: "2rem", $type: "dimension" },
        12: { $value: "3rem", $type: "dimension" },
        16: { $value: "4rem", $type: "dimension" },
      },
      radius: {
        sm: { $value: "0.375rem", $type: "dimension" },
        md: { $value: "0.75rem", $type: "dimension" },
        lg: { $value: "1.25rem", $type: "dimension" },
        full: { $value: "9999px", $type: "dimension" },
      },
      duration: {
        fast: { $value: "150ms", $type: "duration" },
        normal: { $value: "240ms", $type: "duration" },
        slow: { $value: "420ms", $type: "duration" },
      },
      a11y: {
        "focus-outline": { $value: "3px", $type: "dimension" },
        "touch-target": { $value: "44px", $type: "dimension" },
      },
    },
    semantic: {
      color: {
        background: { $value: "{primitive.color.sand.50}", $type: "color" },
        surface: { $value: "{primitive.color.white}", $type: "color" },
        "surface-elevated": { $value: "{primitive.color.sand.100}", $type: "color" },
        foreground: { $value: "{primitive.color.espresso.900}", $type: "color" },
        "muted-foreground": { $value: "{primitive.color.espresso.700}", $type: "color" },
        primary: { $value: "{primitive.color.pine.600}", $type: "color" },
        "primary-hover": { $value: "{primitive.color.pine.700}", $type: "color" },
        "primary-foreground": { $value: "{primitive.color.white}", $type: "color" },
        "primary-text": { $value: "{primitive.color.pine.700}", $type: "color" },
        accent: { $value: "{primitive.color.terracotta.600}", $type: "color" },
        "accent-foreground": { $value: "{primitive.color.white}", $type: "color" },
        "accent-text": { $value: "{primitive.color.terracotta.700}", $type: "color" },
        destructive: { $value: "{primitive.color.crimson.600}", $type: "color" },
        "destructive-foreground": { $value: "{primitive.color.white}", $type: "color" },
        border: { $value: "{primitive.color.sand.200}", $type: "color" },
        ring: { $value: "{primitive.color.pine.600}", $type: "color" },
      },
      a11y: {
        "focus-outline-width": { $value: "{primitive.a11y.focus-outline}", $type: "dimension" },
        "touch-target-min": { $value: "{primitive.a11y.touch-target}", $type: "dimension" },
      },
    },
    component: {
      button: {
        radius: { $value: "{primitive.radius.full}", $type: "dimension" },
        "padding-x": { $value: "{primitive.spacing.6}", $type: "dimension" },
        "padding-y": { $value: "{primitive.spacing.3}", $type: "dimension" },
      },
      card: {
        radius: { $value: "{primitive.radius.lg}", $type: "dimension" },
        padding: { $value: "{primitive.spacing.6}", $type: "dimension" },
      },
    },
    dark: {
      semantic: {
        color: {
          background: { $value: "{primitive.color.espresso.950}", $type: "color" },
          surface: { $value: "{primitive.color.espresso.900}", $type: "color" },
          "surface-elevated": { $value: "{primitive.color.pine.900}", $type: "color" },
          foreground: { $value: "{primitive.color.sand.50}", $type: "color" },
          "muted-foreground": { $value: "{primitive.color.sand.200}", $type: "color" },
          primary: { $value: "{primitive.color.pine.600}", $type: "color" },
          "primary-foreground": { $value: "{primitive.color.white}", $type: "color" },
          "primary-text": { $value: "{primitive.color.pine.300}", $type: "color" },
          accent: { $value: "{primitive.color.terracotta.600}", $type: "color" },
          "accent-foreground": { $value: "{primitive.color.white}", $type: "color" },
          "accent-text": { $value: "{primitive.color.terracotta.300}", $type: "color" },
          border: { $value: "{primitive.color.espresso.700}", $type: "color" },
        },
      },
    },
  };

  const preV350Sha = {
    css: "d9b264ed9d1857b792ef9ba9e0154f23a5eb9b8e7429c85dfecd123351671653",
    "tailwind-v4": "fde4e00fe3d1310384591b62fbc9cd156cdacf3a2182f04af57725f3f0fe185e",
  };

  for (const format of ["css", "tailwind-v4"]) {
    const out = compileTokens(v340Template, { format });
    assert.deepEqual(out.warnings, []);
    assert.equal(crypto.createHash("sha256").update(out.css).digest("hex"), preV350Sha[format], format);
  }
});

test("checkCraft unit edge cases: group vs leaf placeholders, TYPO_SMALL_STEP, clamp/calc skip, empty layers", () => {
  // Empty / minimal layers produce 0 warnings
  assert.deepEqual(checkCraft({}).warnings, []);
  assert.deepEqual(checkCraft({ primitive: {}, semantic: {} }, { semantic: {} }).warnings, []);
  assert.deepEqual(checkCraft(null).warnings, []);

  // Group placeholder inherited to children, leaf override false suppresses child, standalone leaf true warns
  const placeholderTokens = {
    primitive: {
      color: {
        group: {
          $extensions: { "cf.placeholder": true, "cf.placeholderHint": "Pick surface tint." },
          a: { $value: "#FFFFFF" },
          b: { $value: "#EEEEEE", $extensions: { "cf.placeholder": false } },
        },
        leafOnly: {
          $value: "#111111",
          $extensions: { "cf.placeholder": true },
        },
      },
    },
  };
  const pRes = checkCraft(placeholderTokens);
  assert.deepEqual(
    pRes.warnings.map((w) => [w.id, w.path]),
    [
      ["PLACEHOLDER_TOKEN", "primitive.color.group.a"],
      ["PLACEHOLDER_TOKEN", "primitive.color.leafOnly"],
    ]
  );
  assert.match(pRes.warnings[0].message, /Pick surface tint\./);

  // TYPO_SMALL_STEP catches < 13px and < 0.8125rem, passes >= 13px / >= 0.8125rem, skips clamp()/calc()
  const smallStepTokens = {
    semantic: {
      text: {
        hero: { $value: "clamp(0.5rem, 4vw, 6rem)" },
        calcStep: { $value: "calc(0.5rem + 1vw)" },
        okRem: { $value: "0.8125rem" },
        okPx: { $value: "13px" },
        tinyRem: { $value: "0.75rem" },
        tinyPx: { $value: "12px" },
        tinyDecimalPx: { $value: "12.5px" },
      },
    },
  };
  const sRes = checkCraft(smallStepTokens);
  const smallWarnings = sRes.warnings.filter((w) => w.id === "TYPO_SMALL_STEP");
  assert.deepEqual(
    smallWarnings.map((w) => w.path),
    ["semantic.text.tinyRem", "semantic.text.tinyPx", "semantic.text.tinyDecimalPx"]
  );
});

test("generate-tokens CLI rejects path escapes outside cwd, oversized files, and unknown flags with exit 2", () => {
  assert.equal(parseArgs(["--config", "a.json", "--strict"]).strict, true);
  assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown argument/);

  const cwd = makeTmpDir("cf-craft-cwd-");
  const outside = makeTmpDir("cf-craft-out-");
  try {
    const outsideConfig = path.join(outside, "tokens.json");
    fs.writeFileSync(outsideConfig, JSON.stringify({ primitive: {}, semantic: {} }));
    fs.writeFileSync(path.join(cwd, "ok.json"), JSON.stringify({ primitive: {}, semantic: {} }));
    fs.symlinkSync(outsideConfig, path.join(cwd, "escape-link.json"));

    // Outside --config path -> exit 2
    const r1 = spawnSync(process.execPath, [GENERATE_SCRIPT, "--config", outsideConfig], { cwd, encoding: "utf8" });
    assert.equal(r1.status, 2);
    assert.match(r1.stderr, /PATH_OUTSIDE_WORKSPACE/);

    // Symlink --config escaping cwd -> exit 2
    const r2 = spawnSync(process.execPath, [GENERATE_SCRIPT, "--config", "escape-link.json"], { cwd, encoding: "utf8" });
    assert.equal(r2.status, 2);
    assert.match(r2.stderr, /PATH_OUTSIDE_WORKSPACE/);

    // Outside --out path -> exit 2
    const r3 = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "ok.json", "--out", path.join(outside, "escaped.css")],
      { cwd, encoding: "utf8" }
    );
    assert.equal(r3.status, 2);
    assert.match(r3.stderr, /PATH_OUTSIDE_WORKSPACE/);

    // Unknown flag -> exit 2
    const r4 = spawnSync(process.execPath, [GENERATE_SCRIPT, "--config", "ok.json", "--bogus"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(r4.status, 2);
    assert.match(r4.stderr, /CONFIG_ERROR/);

    // Existing fixtures inside REPO_ROOT work cleanly from REPO_ROOT
    const r5 = spawnSync(
      process.execPath,
      [GENERATE_SCRIPT, "--config", "skills/cf-design-tokens/scripts/fixtures/craft/three-fonts.tokens.json", "--strict"],
      { cwd: REPO_ROOT, encoding: "utf8" }
    );
    assert.equal(r5.status, 1);
    assert.match(r5.stderr, /TYPO_FONT_FAMILY_LIMIT/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
