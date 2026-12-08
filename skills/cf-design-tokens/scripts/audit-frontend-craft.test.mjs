import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ConfigError,
  MAX_FILE_BYTES,
  auditDirectory,
  auditFiles,
  parseArgs,
  stripComments,
} from "./audit-frontend-craft.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CLI_PATH = path.join(__dirname, "audit-frontend-craft.mjs");
const CRAFT_FIXTURES = path.join(__dirname, "fixtures/craft");
const SLOP_SITE_DIR = path.join(CRAFT_FIXTURES, "slop-site");
const CLEAN_SITE_DIR = path.join(CRAFT_FIXTURES, "clean-site");
const SLOP_EXPECTED_PATH = path.join(CRAFT_FIXTURES, "slop-site.expected.json");

function runCli(args, cwd = REPO_ROOT) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: "utf8",
  });
}

function withTempWorkspace(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cf-craft-audit-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("S6: slop-site matches slop-site.expected.json exactly (file, line, id) and exits 1", () => {
  const relSlop = path.relative(REPO_ROOT, SLOP_SITE_DIR);
  const res = runCli(["--dir", relSlop, "--json"]);
  assert.equal(res.status, 1, `Expected exit 1, got ${res.status}. stderr=${res.stderr}`);

  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.status, "FAIL");
  assert.equal(parsed.errors, 2);
  assert.equal(parsed.warnings, 8);

  const expected = JSON.parse(fs.readFileSync(SLOP_EXPECTED_PATH, "utf8"));
  const actualKeyed = parsed.findings.map(({ file, line, id }) => ({ file, line, id }));
  assert.deepEqual(actualKeyed, expected);

  for (const finding of parsed.findings) {
    assert.ok(finding.severity === "error" || finding.severity === "warning");
    assert.equal(typeof finding.excerpt, "string");
    assert.ok(finding.excerpt.length > 0 && finding.excerpt.length <= 120);
  }
});

test("S7: clean-site passes --strict with exit 0 and zero findings", () => {
  const relClean = path.relative(REPO_ROOT, CLEAN_SITE_DIR);
  const res = runCli(["--dir", relClean, "--strict", "--json"]);
  assert.equal(res.status, 0, `Expected exit 0, got ${res.status}. stderr=${res.stderr}`);

  const parsed = JSON.parse(res.stdout);
  assert.deepEqual(parsed, {
    status: "PASS",
    errors: 0,
    warnings: 0,
    findings: [],
  });
});

test("warning-only findings exit 0 without --strict and exit 1 with --strict, formatting text output properly", () => {
  withTempWorkspace((ws) => {
    const src = path.join(ws, "src");
    fs.mkdirSync(src);
    fs.writeFileSync(
      path.join(src, "hero.tsx"),
      'export const Hero = () => <span className="kicker">Hello</span>;\n'
    );

    const nonStrict = runCli(["--dir", "src"], ws);
    assert.equal(nonStrict.status, 0);
    assert.match(nonStrict.stdout, /^hero\.tsx:1 \[CRAFT_EYEBROW\] \(warning\)/m);

    const strict = runCli(["--dir", "src", "--strict"], ws);
    assert.equal(strict.status, 1);
    assert.match(strict.stderr, /^hero\.tsx:1 \[CRAFT_EYEBROW\] \(warning\)/m);
  });
});

test("--allow-mono permits 3 font families and flags the 4th across @font-face, next/font, and Google Fonts", () => {
  const threeFonts = [
    {
      file: "a.tsx",
      ext: "tsx",
      content: `import { Inter, Fraunces } from "next/font/google";\nexport const A = () => <p>Hi</p>;\n`,
    },
    {
      file: "b.css",
      ext: "css",
      content: `@font-face {\n  font-family: "IBM Plex Mono";\n  src: local("Menlo");\n}\n`,
    },
  ];

  const defaultRun = auditFiles(threeFonts, { allowMono: false });
  assert.equal(defaultRun.warnings, 1);
  assert.equal(defaultRun.findings[0].id, "CRAFT_FONT_FAMILY_LIMIT");
  assert.equal(defaultRun.findings[0].file, "b.css");
  assert.equal(defaultRun.findings[0].line, 2);

  const allowMonoRun = auditFiles(threeFonts, { allowMono: true });
  assert.equal(allowMonoRun.warnings, 0);

  const fourFonts = [
    ...threeFonts,
    {
      file: "c.html",
      ext: "html",
      content:
        '<!doctype html><head><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400&family=Playfair+Display:wght@700&display=swap" rel="stylesheet" /></head>',
    },
  ];
  const fourRun = auditFiles(fourFonts, { allowMono: true });
  assert.equal(fourRun.warnings, 1);
  assert.equal(fourRun.findings[0].id, "CRAFT_FONT_FAMILY_LIMIT");
  assert.equal(fourRun.findings[0].file, "c.html");
  assert.equal(fourRun.findings[0].line, 1);

  // Deduplication: same family declared multiple times (different weights) counts once
  const dupWeights = [
    {
      file: "fonts.css",
      ext: "css",
      content: [
        '@font-face { font-family: "Inter"; font-weight: 400; }',
        '@font-face { font-family: "Inter"; font-weight: 700; }',
        '@font-face { font-family: "Fraunces"; font-weight: 600; }',
      ].join("\n"),
    },
  ];
  assert.equal(auditFiles(dupWeights).findings.length, 0);

  // next/font/local calls counted
  const localFonts = [
    {
      file: "fonts.tsx",
      ext: "tsx",
      content: [
        'import localFont from "next/font/local";',
        'const display = localFont({ src: "./a.woff2" });',
        'const body = localFont({ src: "./b.woff2" });',
        'const mono = localFont({ src: "./c.woff2" });',
      ].join("\n"),
    },
  ];
  const localDefault = auditFiles(localFonts);
  assert.equal(localDefault.findings.length, 1);
  assert.equal(localDefault.findings[0].id, "CRAFT_FONT_FAMILY_LIMIT");
  assert.equal(localDefault.findings[0].line, 4);
  assert.equal(auditFiles(localFonts, { allowMono: true }).findings.length, 0);
});

test("Addendum A1 CRAFT_VH_SCREEN flags h-screen, min-h-screen, 100vh and allows 100dvh / min-h-[100dvh]", () => {
  const res = auditFiles([
    {
      file: "bad.tsx",
      ext: "tsx",
      content: [
        '<div className="h-screen">',
        '<div className="md:min-h-screen">',
        '<div className="min-h-[100vh]">',
        '<div className="min-h-[100dvh]">',
      ].join("\n"),
    },
    {
      file: "bad.css",
      ext: "css",
      content: [
        ".a { height: 100vh; }",
        ".b { min-height: 100dvh; }",
        ".c { height: 50vh; }",
      ].join("\n"),
    },
  ]);

  assert.deepEqual(
    res.findings.map(({ file, line, id, excerpt }) => ({ file, line, id, excerpt })),
    [
      { file: "bad.css", line: 1, id: "CRAFT_VH_SCREEN", excerpt: "100vh" },
      { file: "bad.tsx", line: 1, id: "CRAFT_VH_SCREEN", excerpt: "h-screen" },
      { file: "bad.tsx", line: 2, id: "CRAFT_VH_SCREEN", excerpt: "min-h-screen" },
      { file: "bad.tsx", line: 3, id: "CRAFT_VH_SCREEN", excerpt: "100vh" },
    ]
  );
});

test("Addendum A1 CRAFT_PLACEHOLDER_PERSONA flags all dummy names, LABEL // 202x, and 99.9[89]% uptime", () => {
  const res = auditFiles([
    {
      file: "copy.tsx",
      ext: "tsx",
      content: [
        "export function Copy() {",
        "  return (",
        "    <section>",
        "      <p>John Doe leads operations.</p>",
        "      <p>Jane Doe reviewed the spec.</p>",
        "      <p>Built for Acme Corp teams.</p>",
        "      <h2>Nexus Cloud Engine</h2>",
        "      <span>LABEL // 2026</span>",
        "      <p>",
        "        LABEL // 2025",
        "      </p>",
        "      <p>Guaranteed 99.99% uptime every quarter.</p>",
        "      <p>Guaranteed 99.98% Uptime SLA.</p>",
        "      <p>Measured 99.9% uptime over 90 days.</p>",
        "    </section>",
        "  );",
        "}",
      ].join("\n"),
    },
    {
      file: "ignore-css.css",
      ext: "css",
      content: '/* not copy */ .nexus { content: "John Doe"; }\n',
    },
  ]);

  assert.deepEqual(
    res.findings.map(({ file, line, id }) => ({ file, line, id })),
    [
      { file: "copy.tsx", line: 4, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 5, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 6, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 7, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 8, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 10, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 12, id: "CRAFT_PLACEHOLDER_PERSONA" },
      { file: "copy.tsx", line: 13, id: "CRAFT_PLACEHOLDER_PERSONA" },
    ]
  );
});

test("core rules cover transition-all, reduced-motion guards, eyebrow tracking, numbering, filler, em-dash, and fake telemetry", () => {
  // Eyebrow tracking-[0.2em] + uppercase, secret on same line must NOT leak into excerpt
  const eyebrowRes = auditFiles([
    {
      file: "card.tsx",
      ext: "tsx",
      content: [
        '<span data-secret="sk_live_SUPER_SECRET_VALUE" className="text-xs uppercase tracking-[0.2em]">Tag</span>',
        '<span className="uppercase tracking-tight">Clean</span>',
        '<span className="uppercase tracking-[0.05em]">Clean</span>',
        '<span className="overline-label">Tag</span>',
      ].join("\n"),
    },
  ]);
  assert.equal(eyebrowRes.findings.length, 2);
  assert.equal(eyebrowRes.findings[0].line, 1);
  assert.ok(!eyebrowRes.findings[0].excerpt.includes("SUPER_SECRET"));
  assert.equal(eyebrowRes.findings[1].line, 4);

  // Reduced motion cleared by useReducedMotion / motion-reduce: / motion-safe:
  for (const guard of [
    "@media (prefers-reduced-motion: reduce) {}",
    "const reduced = useReducedMotion();",
    '<div className="motion-reduce:animate-none" />',
    '<div className="motion-safe:animate-[pulse_2s]" />',
  ]) {
    const guarded = auditFiles([
      { file: "a.css", ext: "css", content: ".x { animation: fade 200ms ease-out; }" },
      { file: "b.tsx", ext: "tsx", content: guard },
    ]);
    assert.equal(
      guarded.findings.filter((f) => f.id === "CRAFT_REDUCED_MOTION_MISSING").length,
      0,
      `Guard should clear reduced-motion finding: ${guard}`
    );
  }

  // animation: none alone does NOT trigger CRAFT_REDUCED_MOTION_MISSING
  const animNone = auditFiles([
    { file: "reset.css", ext: "css", content: ".x { animation: none; }" },
  ]);
  assert.equal(animNone.findings.length, 0);

  // Decorative numbering, filler copy, em-dash vs range en-dash, fake telemetry (single & multi-line)
  const copyRes = auditFiles([
    {
      file: "page.tsx",
      ext: "tsx",
      content: [
        "<h1>[01] Launch</h1>",
        "<h3>IV. Appendix</h3>",
        "<h4>01. Ignored h4</h4>",
        "<h2><span>Supercharged</span> pipelines</h2>",
        "<p>Seamlessly elevate body paragraph is ignored</p>",
        "<p>Range 2020–2026 is clean</p>",
        "<p>Spaced en-dash – flagged</p>",
        "<span> SCROLL </span>",
        "<span>Scroll ↓</span>",
        "<span>live</span>",
        "<div>",
        "  LIVE",
        "</div>",
        '<button className="hover:transition-all">Go</button>',
      ].join("\n"),
    },
    {
      file: "styles.css",
      ext: "css",
      content: '.quote::before { content: "—"; }\n',
    },
  ]);

  assert.deepEqual(
    copyRes.findings.map(({ file, line, id }) => ({ file, line, id })),
    [
      { file: "page.tsx", line: 1, id: "CRAFT_DECORATIVE_NUMBERING" },
      { file: "page.tsx", line: 2, id: "CRAFT_DECORATIVE_NUMBERING" },
      { file: "page.tsx", line: 4, id: "CRAFT_FILLER_COPY" },
      { file: "page.tsx", line: 7, id: "CRAFT_EM_DASH" },
      { file: "page.tsx", line: 8, id: "CRAFT_FAKE_TELEMETRY" },
      { file: "page.tsx", line: 9, id: "CRAFT_FAKE_TELEMETRY" },
      { file: "page.tsx", line: 12, id: "CRAFT_FAKE_TELEMETRY" },
      { file: "page.tsx", line: 14, id: "CRAFT_TRANSITION_ALL" },
    ]
  );
});

test("@craft-ignore-file (first 5 lines) and @craft-ignore-next-line suppress findings accurately", () => {
  const res = auditFiles([
    {
      file: "ignored-js.tsx",
      ext: "tsx",
      content: [
        "// line 1",
        "// line 2",
        "// line 3",
        "// line 4",
        "// @craft-ignore-file",
        '<span className="eyebrow">Ignored</span>',
      ].join("\n"),
    },
    {
      file: "ignored-css.css",
      ext: "css",
      content: "/* @craft-ignore-file */\n.a { transition: all 200ms; }\n",
    },
    {
      file: "ignored-html.html",
      ext: "html",
      content: "<!-- @craft-ignore-file -->\n<p>Built — ignored</p>\n",
    },
    {
      file: "too-late.tsx",
      ext: "tsx",
      content: [
        "// 1",
        "// 2",
        "// 3",
        "// 4",
        "// 5",
        "// @craft-ignore-file",
        '<span className="eyebrow">Not ignored</span>',
      ].join("\n"),
    },
    {
      file: "next-line.tsx",
      ext: "tsx",
      content: [
        "// @craft-ignore-next-line",
        '<span className="eyebrow">Skipped</span>',
        '<span className="eyebrow">Flagged</span>',
        "{/* @craft-ignore-next-line */}",
        "<p>Ignored — dash</p>",
        "<p>Flagged — dash</p>",
      ].join("\n"),
    },
  ]);

  assert.deepEqual(
    res.findings.map(({ file, line, id }) => ({ file, line, id })),
    [
      { file: "next-line.tsx", line: 3, id: "CRAFT_EYEBROW" },
      { file: "next-line.tsx", line: 6, id: "CRAFT_EM_DASH" },
      { file: "too-late.tsx", line: 7, id: "CRAFT_EYEBROW" },
    ]
  );
});

test("comment stripping ignores //, /* */, <!-- --> while preserving line numbers, URLs, apostrophes, and JSX LABEL // 2026", () => {
  const source = [
    "// Line comment with em-dash — ignored",
    "/* Multi-line",
    "   block comment with — and Acme Corp",
    "*/",
    "<!-- HTML comment with — and LIVE -->",
    'const url = "https://fonts.googleapis.com/css2?family=Inter"; // trailing — ignored',
    "<p>Don't break on apostrophe — flag this line 7</p>",
    "<p>LABEL // 2026</p>",
  ].join("\n");

  const { stripped } = stripComments(source, "tsx");
  assert.equal(stripped.split("\n").length, source.split("\n").length);

  const res = auditFiles([{ file: "comments.tsx", ext: "tsx", content: source }]);
  assert.deepEqual(
    res.findings.map(({ file, line, id }) => ({ file, line, id })),
    [
      { file: "comments.tsx", line: 7, id: "CRAFT_EM_DASH" },
      { file: "comments.tsx", line: 8, id: "CRAFT_PLACEHOLDER_PERSONA" },
    ]
  );
});

test("default scan excludes .json, .md, skipped directories, and files > 1 MB, and enforces SCAN_LIMIT", () => {
  withTempWorkspace((ws) => {
    const src = path.join(ws, "src");
    fs.mkdirSync(path.join(src, "node_modules"), { recursive: true });
    fs.mkdirSync(path.join(src, ".next"), { recursive: true });
    fs.mkdirSync(path.join(src, "dist"), { recursive: true });

    fs.writeFileSync(path.join(src, "copy.json"), '{"title":"Built — for Acme Corp"}\n');
    fs.writeFileSync(path.join(src, "README.md"), "# 01. Seamlessly elevate — Acme Corp\n");
    fs.writeFileSync(
      path.join(src, "node_modules/pkg.tsx"),
      '<span className="eyebrow">Ignored</span>\n'
    );
    fs.writeFileSync(
      path.join(src, ".next/chunk.tsx"),
      '<span className="eyebrow">Ignored</span>\n'
    );
    fs.writeFileSync(
      path.join(src, "dist/out.tsx"),
      '<span className="eyebrow">Ignored</span>\n'
    );
    // > 1 MB file must be skipped
    const oversized = `<p>${"a".repeat(MAX_FILE_BYTES + 128)} — Acme Corp</p>\n`;
    fs.writeFileSync(path.join(src, "huge.tsx"), oversized);

    const clean = auditDirectory("src", { cwd: ws, strict: true });
    assert.equal(clean.status, "PASS");
    assert.equal(clean.findings.length, 0);

    // SCAN_LIMIT enforcement (exitCode 2)
    fs.writeFileSync(path.join(src, "f1.tsx"), "export const A = 1;\n");
    fs.writeFileSync(path.join(src, "f2.tsx"), "export const B = 2;\n");
    fs.writeFileSync(path.join(src, "f3.tsx"), "export const C = 3;\n");
    assert.throws(
      () => auditDirectory("src", { cwd: ws, maxFiles: 2 }),
      (err) => err instanceof ConfigError && err.code === "SCAN_LIMIT" && err.exitCode === 2
    );
  });
});

test("CLI rejects path escape, symlink escape, unknown flags, missing values, missing dir (exit 2) and supports symlinked CLI execution", () => {
  withTempWorkspace((ws) => {
    const sub = path.join(ws, "project");
    const outside = path.join(ws, "outside");
    fs.mkdirSync(sub);
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(sub, "escape-link"));

    // Path escape via ..
    const escapeDotDot = runCli(["--dir", "../outside"], sub);
    assert.equal(escapeDotDot.status, 2);

    // Path escape via symlink inside workspace
    const escapeSymlink = runCli(["--dir", "escape-link"], sub);
    assert.equal(escapeSymlink.status, 2);

    // Unknown flag
    const unknownFlag = runCli(["--dir", ".", "--bogus"], sub);
    assert.equal(unknownFlag.status, 2);

    // Missing flag value
    const missingVal = runCli(["--dir"], sub);
    assert.equal(missingVal.status, 2);

    // Missing directory
    const missingDir = runCli(["--dir", "does-not-exist"], sub);
    assert.equal(missingDir.status, 2);

    // Invalid --ext
    assert.throws(() => parseArgs(["--dir", ".", "--ext", ",,"]), ConfigError);

    // Symlink invocation of CLI executes main() via isDirectExecution
    const symlinkCli = path.join(ws, "link-audit-frontend-craft.mjs");
    fs.symlinkSync(CLI_PATH, symlinkCli);
    const helpRes = spawnSync(process.execPath, [symlinkCli, "--help"], { encoding: "utf8" });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /Usage: node audit-frontend-craft\.mjs/);
  });
});

test("ReDoS guard: ~950 KB single-line pathological TSX finishes well under 2000 ms", () => {
  withTempWorkspace((ws) => {
    const src = path.join(ws, "src");
    fs.mkdirSync(src);

    // Construct ~950 KB single line with adversarial tokens for every rule regex
    const unit =
      '<div className="uppercase tracking-tight foo bar"><span>text // not comment</span><h2>normal title ' +
      "a".repeat(60) +
      "</h2></div>";
    const repeatCount = Math.floor((950 * 1024) / unit.length);
    const payload = unit.repeat(repeatCount) + '<span className="h-screen">end</span>';
    assert.ok(Buffer.byteLength(payload, "utf8") < MAX_FILE_BYTES);
    assert.ok(Buffer.byteLength(payload, "utf8") > 900 * 1024);

    fs.writeFileSync(path.join(src, "single-line.tsx"), payload);

    const start = performance.now();
    const res = auditDirectory("src", { cwd: ws });
    const elapsedMs = performance.now() - start;

    assert.ok(elapsedMs < 2000, `Expected < 2000 ms on ~950 KB single line, took ${elapsedMs.toFixed(1)} ms`);
    assert.equal(res.findings.length, 1);
    assert.equal(res.findings[0].id, "CRAFT_VH_SCREEN");
    assert.equal(res.findings[0].line, 1);
  });
});

test("B1 regression: multi-weight Google Fonts CSS2 URLs with semicolons count all families", () => {
  const htmlLink = [
    "<head>",
    '  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:wght@400;700&family=Inter:wght@400;600&family=IBM+Plex+Mono:wght@400;700&display=swap" />',
    "</head>",
  ].join("\n");

  const linkRes = auditFiles([{ file: "index.html", ext: "html", content: htmlLink }]);
  assert.deepEqual(
    linkRes.findings.map(({ file, line, id, excerpt }) => ({ file, line, id, excerpt })),
    [{ file: "index.html", line: 2, id: "CRAFT_FONT_FAMILY_LIMIT", excerpt: "IBM Plex Mono (3/2)" }]
  );

  const linkAllowMono = auditFiles([{ file: "index.html", ext: "html", content: htmlLink }], { allowMono: true });
  assert.equal(linkAllowMono.findings.length, 0);

  const cssImport =
    '@import url("https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,400;1,700&family=Inter:wght@400;600&family=IBM+Plex+Mono:wght@400;700&display=swap");\n';
  const cssRes = auditFiles([{ file: "styles.css", ext: "css", content: cssImport }]);
  assert.deepEqual(
    cssRes.findings.map(({ file, line, id, excerpt }) => ({ file, line, id, excerpt })),
    [{ file: "styles.css", line: 1, id: "CRAFT_FONT_FAMILY_LIMIT", excerpt: "IBM Plex Mono (3/2)" }]
  );

  const unquotedCssImport =
    "@import url(https://fonts.googleapis.com/css2?family=Fraunces:wght@400;700&family=Inter:wght@400;600&family=IBM+Plex+Mono:wght@400;700&display=swap);\n";
  const unquotedRes = auditFiles([{ file: "unquoted.css", ext: "css", content: unquotedCssImport }]);
  assert.deepEqual(
    unquotedRes.findings.map(({ file, line, id, excerpt }) => ({ file, line, id, excerpt })),
    [{ file: "unquoted.css", line: 1, id: "CRAFT_FONT_FAMILY_LIMIT", excerpt: "IBM Plex Mono (3/2)" }]
  );
});
