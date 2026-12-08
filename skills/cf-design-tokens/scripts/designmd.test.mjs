import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  AdapterError,
  DESIGNMD_INTEGRITY,
  MAX_FILE_BYTES,
  confinePath,
  evaluateAudit,
  evaluateLicenses,
  loadUpstream,
  normalizeDiff,
  parseArgs as parseAdapterArgs,
  readDesignFile,
  resolveHome,
  runSetup,
  runUpstreamCli,
  toModelJSON,
  verifyInstall,
} from "./designmd-adapter.mjs";
import { buildTokens, colorValue, parseArgs as parseBridgeArgs, runBridge, serializeTokens } from "./design-bridge.mjs";
import {
  checkCompositeContrast,
  checkSemanticContrast,
  compileTokens,
  compositeOver,
  parseColor,
  sampleBackdrop,
} from "./generate-tokens.mjs";
import {
  buildTokenColorIndex,
  extractColorLiterals,
  normalizeColorLiteral,
  parseArgs as parseValArgs,
  scanDesignMdProse,
} from "./validate-tokens.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, "fixtures");
const TEMPLATE_PATH = path.resolve(__dirname, "../resources/tokens.template.json");
const GOLDEN = JSON.parse(fs.readFileSync(path.join(FIXTURES, "composite-golden.json"), "utf8"));
const TOL = GOLDEN.algorithm.tolerance;
const ADAPTER = path.join(__dirname, "designmd-adapter.mjs");
const BRIDGE = path.join(__dirname, "design-bridge.mjs");
const GENERATE = path.join(__dirname, "generate-tokens.mjs");
const VALIDATE = path.join(__dirname, "validate-tokens.mjs");
const INTEGRATION = process.env.CF_DESIGNMD_INTEGRATION === "1";
const REAL_HOME = resolveHome();
const CACHE_INSTALLED = (() => {
  try {
    verifyInstall(REAL_HOME);
    return true;
  } catch {
    return false;
  }
})();

/** S11 baseline: sha256 of tokens.template.json v2 compiled by generate-tokens.mjs (regenerated in v3.5.0 per frontend-craft-spec §6/§8). */
const S11_BASELINE_SHA256 = {
  css: "4baaf5de2cc041df06e26a4640dcac0f28371760391fb8ebeebfb048ace0cb8f",
  "tailwind-v4": "70bb6ba9376ecd219b8ef68151e21757818761d69839d1686bf35dba28ecef7a",
};

function tmpDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function near(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) <= TOL, `${msg ?? ""} expected ${expected} ±${TOL}, got ${actual}`);
}

/** Creates a fake pinned cache (no network) so install/integrity logic can be tested. */
function fakeCache(dir, { integrity = DESIGNMD_INTEGRITY, version = "0.4.0", linterSource } = {}) {
  const pkg = path.join(dir, "node_modules", "@google", "design.md");
  fs.mkdirSync(path.join(pkg, "dist", "linter"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules", ".bin"), { recursive: true });
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "@google/design.md", version }));
  fs.writeFileSync(path.join(pkg, "dist", "linter", "index.js"), linterSource ?? "export function lint() { return {}; }\n");
  fs.writeFileSync(path.join(pkg, "LICENSE"), "Apache License\nVersion 2.0\n");
  fs.writeFileSync(
    path.join(dir, "package-lock.json"),
    JSON.stringify({ packages: { "node_modules/@google/design.md": { version: "0.4.0", integrity } } })
  );
  return dir;
}

/* ------------------------------------------------------------------ */
/* Mocked upstream lint report (the ONLY mock boundary)                */
/* ------------------------------------------------------------------ */

function color(hex, r, g, b, a) {
  const c = { type: "color", hex, r, g, b, luminance: 0 };
  if (a !== undefined) c.a = a;
  return c;
}

function mockLintReport({ extensions = {}, findings = [] } = {}) {
  const primary = color("#ffffff", 255, 255, 255);
  const tertiary = color("#ffffff", 255, 255, 255);
  const surface = color("#0b1326", 11, 19, 38);
  const onSurface = color("#dae2fd", 218, 226, 253);
  const variant = color("#c4c7c8", 196, 199, 200);
  const labelSm = {
    type: "typography",
    fontFamily: "Inter",
    fontSize: { type: "dimension", value: 12, unit: "px" },
    fontWeight: 600,
    lineHeight: { type: "dimension", value: 16, unit: "px" },
  };
  const lg = { type: "dimension", value: 1, unit: "rem" };
  const pad = { type: "dimension", value: 20, unit: "px" };
  const colors = new Map([
    ["primary", primary],
    ["tertiary", tertiary],
    ["surface", surface],
    ["on-surface", onSurface],
    ["on-surface-variant", variant],
  ]);
  const symbolTable = new Map([
    ["colors.primary", primary],
    ["colors.tertiary", tertiary],
    ["colors.surface", surface],
    ["colors.on-surface", onSurface],
    ["colors.on-surface-variant", variant],
    ["typography.label-sm", labelSm],
    ["rounded.lg", lg],
    ["spacing.pad", pad],
  ]);
  const components = new Map([
    [
      "glass",
      {
        properties: new Map([
          ["backgroundColor", color("#ffffff33", 255, 255, 255, 0.2)],
          ["textColor", primary],
          ["rounded", lg],
          ["padding", pad],
        ]),
        unresolvedRefs: [],
      },
    ],
    [
      "label",
      {
        properties: new Map([
          ["textColor", variant],
          ["onSurface", "glass"],
          ["typography", labelSm],
          ["height", { type: "dimension", value: 48, unit: "px" }],
        ]),
        unresolvedRefs: [],
      },
    ],
  ]);
  return {
    designSystem: {
      name: "Mock Glass",
      colors,
      typography: new Map([["label-sm", labelSm]]),
      rounded: new Map([["lg", lg]]),
      spacing: new Map([["pad", pad]]),
      components,
      symbolTable,
      unknownKeys: Object.keys(extensions),
      unknownKeyValues: { ...extensions, "not-ours": { a: 1 } },
    },
    findings: [
      { severity: "warning", path: "components.label.onSurface", message: "not a sub-token", rule: "broken-ref" },
      { severity: "warning", path: "x-cf-elevation", message: "token-like", rule: "token-like-ignored" },
      { severity: "info", message: "summary", rule: "token-summary" },
      ...findings,
    ],
    summary: { errors: 0, warnings: 2, infos: 1 },
    documentSections: [
      { heading: "", content: "---\nname: Mock\n---" },
      { heading: "Colors", content: "## Colors\n\nUse #FFFFFF text." },
    ],
  };
}

const MOCK_EXT = {
  "x-cf-backdrop": { kind: "gradient", stops: ["#1E3A8A", "#7E22CE", "#DB2777"] },
  "x-cf-elevation": { "glass-standard": { blur: "20px", fill: "rgba(11, 19, 38, 0.35)", shadow: "0 8px 32px 0 rgba(0, 0, 0, 0.1)" } },
  "x-cf-semantic": { "muted-foreground": "{colors.on-surface}" },
  "x-cf-dark": { background: "#0b1326" },
};

const mockImporter = (report) => async () => ({ lint: () => report });

/* ------------------------------------------------------------------ */
/* Adapter: args, home, confinement, install, integrity                */
/* ------------------------------------------------------------------ */

test("adapter parseArgs accepts every subcommand and rejects unknown/missing flags", () => {
  assert.deepEqual(parseAdapterArgs(["model", "--file", "DESIGN.md"]).file, "DESIGN.md");
  assert.equal(parseAdapterArgs(["spec", "--rules"]).rules, true);
  assert.equal(parseAdapterArgs(["spec"]).rules, false);
  assert.equal(parseAdapterArgs(["setup"]).command, "setup");
  const d = parseAdapterArgs(["diff", "--base", "a.md", "--head", "b.md"]);
  assert.deepEqual([d.base, d.head], ["a.md", "b.md"]);
  // QA N6: `--json` is accepted as a no-op across JSON-emitting subcommands.
  const dj = parseAdapterArgs(["diff", "--base", "a.md", "--head", "b.md", "--json"]);
  assert.deepEqual([dj.base, dj.head], ["a.md", "b.md"]);
  assert.equal(parseAdapterArgs(["export", "--file", "x.md", "--format", "dtcg"]).format, "dtcg");
  const bad = [
    [],
    ["bogus"],
    ["model"],
    ["model", "--file"],
    ["model", "--file", "x", "--rules"],
    ["diff", "--base", "a.md"],
    ["export", "--file", "x.md", "--format", "scss"],
    ["export", "--file", "x.md"],
    ["setup", "--force"],
    ["spec", "--rulesOnly"],
  ];
  for (const argv of bad) {
    assert.throws(() => parseAdapterArgs(argv), (e) => e instanceof AdapterError && e.code === "CONFIG_ERROR", argv.join(" "));
  }
});

test("resolveHome honours CF_DESIGNMD_HOME, then XDG_CACHE_HOME, then ~/.cache", () => {
  assert.equal(resolveHome({ CF_DESIGNMD_HOME: "/x/y" }), path.resolve("/x/y"));
  assert.equal(resolveHome({ XDG_CACHE_HOME: "/c" }), path.join("/c", "code-factory", "designmd", "0.4.0"));
  assert.equal(resolveHome({}), path.join(os.homedir(), ".cache", "code-factory", "designmd", "0.4.0"));
});

test("path confinement rejects paths and symlinks outside cwd; FILE_TOO_LARGE above 512 KB", () => {
  const cwd = tmpDir("cf-dm-cwd-");
  const outside = tmpDir("cf-dm-out-");
  try {
    fs.writeFileSync(path.join(outside, "DESIGN.md"), "# x");
    fs.writeFileSync(path.join(cwd, "ok.md"), "# ok");
    assert.equal(readDesignFile("ok.md", { cwd }).content, "# ok");
    assert.throws(() => confinePath(path.join(outside, "DESIGN.md"), { cwd }), { code: "PATH_OUTSIDE_WORKSPACE" });
    assert.throws(() => confinePath("../" + path.basename(outside) + "/DESIGN.md", { cwd }), { code: "PATH_OUTSIDE_WORKSPACE" });
    fs.symlinkSync(path.join(outside, "DESIGN.md"), path.join(cwd, "link.md"));
    assert.throws(() => readDesignFile("link.md", { cwd }), { code: "PATH_OUTSIDE_WORKSPACE" });
    // QA N1: symlinked parent + non-existent nested subdirectory cannot escape cwd before mkdirSync.
    fs.symlinkSync(outside, path.join(cwd, "symlinkOut"));
    assert.throws(
      () => confinePath("symlinkOut/newSubdir/tokens.json", { cwd, mustExist: false }),
      { code: "PATH_OUTSIDE_WORKSPACE" }
    );
    assert.throws(() => confinePath(path.join(outside, "new.json"), { cwd, mustExist: false }), { code: "PATH_OUTSIDE_WORKSPACE" });
    assert.equal(confinePath("sub/new.json", { cwd, mustExist: false }), path.join(cwd, "sub", "new.json"));
    fs.writeFileSync(path.join(cwd, "big.md"), Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    assert.throws(() => readDesignFile("big.md", { cwd }), { code: "FILE_TOO_LARGE" });
    fs.writeFileSync(path.join(cwd, "edge.md"), Buffer.alloc(MAX_FILE_BYTES, 0x61));
    assert.equal(readDesignFile("edge.md", { cwd }).content.length, MAX_FILE_BYTES);
    assert.throws(() => readDesignFile("missing.md", { cwd }), { code: "CONFIG_ERROR" });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("verifyInstall: DESIGNMD_NOT_INSTALLED on empty cache, DESIGNMD_INTEGRITY_MISMATCH on tampered lock/version", async () => {
  const empty = tmpDir("cf-dm-empty-");
  const bad = tmpDir("cf-dm-bad-");
  const badVer = tmpDir("cf-dm-badver-");
  const good = tmpDir("cf-dm-good-");
  try {
    assert.throws(() => verifyInstall(empty), (e) => e.code === "DESIGNMD_NOT_INSTALLED" && /setup/.test(e.message) && e.exitCode === 2);
    fakeCache(bad, { integrity: "sha512-tampered" });
    assert.throws(() => verifyInstall(bad), { code: "DESIGNMD_INTEGRITY_MISMATCH" });
    fakeCache(badVer, { version: "0.4.1" });
    assert.throws(() => verifyInstall(badVer), { code: "DESIGNMD_INTEGRITY_MISMATCH" });
    fakeCache(good);
    assert.ok(verifyInstall(good).linter.endsWith(path.join("dist", "linter", "index.js")));
    const mod = await loadUpstream({ home: good, importer: async () => ({ lint: () => "mocked" }) });
    assert.equal(mod.lint(), "mocked");
    await assert.rejects(loadUpstream({ home: good, importer: async () => ({}) }), { code: "DESIGNMD_INTEGRITY_MISMATCH" });
    await assert.rejects(loadUpstream({ home: empty, importer: async () => ({ lint() {} }) }), { code: "DESIGNMD_NOT_INSTALLED" });
  } finally {
    for (const d of [empty, bad, badVer, good]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test("A1: `spec --rules` exits 2 with setup guidance when CF_DESIGNMD_HOME is an empty dir", () => {
  const empty = tmpDir("cf-dm-spec-");
  try {
    const res = spawnSync(process.execPath, [ADAPTER, "spec", "--rules"], {
      encoding: "utf8",
      env: { ...process.env, CF_DESIGNMD_HOME: empty },
    });
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    const err = JSON.parse(res.stderr.trim());
    assert.equal(err.code, "DESIGNMD_NOT_INSTALLED");
    assert.match(err.message, /designmd-adapter\.mjs setup/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test("adapter CLI: unknown flag -> exit 2 CONFIG_ERROR; outside path -> exit 2 PATH_OUTSIDE_WORKSPACE", () => {
  const r1 = spawnSync(process.execPath, [ADAPTER, "lint", "--file", "x.md", "--nope"], { encoding: "utf8" });
  assert.equal(r1.status, 2);
  assert.equal(JSON.parse(r1.stderr).code, "CONFIG_ERROR");
  const r2 = spawnSync(process.execPath, [ADAPTER, "model", "--file", TEMPLATE_PATH], {
    encoding: "utf8",
    cwd: FIXTURES,
  });
  assert.equal(r2.status, 2);
  assert.equal(JSON.parse(r2.stderr).code, "PATH_OUTSIDE_WORKSPACE");
  const r3 = spawnSync(process.execPath, [ADAPTER, "--help"], { encoding: "utf8" });
  assert.equal(r3.status, 0);
  assert.match(r3.stdout, /designmd-adapter\.mjs spec\s+\[--rules\]/);
});

test("runUpstreamCli maps timeout, stdout cap and non-zero exits (exec mocked)", async () => {
  const home = fakeCache(tmpDir("cf-dm-exec-"));
  try {
    let seen;
    const ok = await runUpstreamCli(["spec"], {
      home,
      exec: async (file, args, options) => {
        seen = { file, args, options };
        return { error: null, stdout: "{}", stderr: "" };
      },
    });
    assert.equal(ok, "{}");
    assert.equal(seen.file, process.execPath);
    assert.equal(seen.args[0], path.join(home, "node_modules", ".bin", "design.md"));
    assert.equal(seen.options.timeout, 30000);
    assert.equal(seen.options.maxBuffer, 4 * 1024 * 1024);
    assert.equal(seen.options.shell, false);
    await assert.rejects(
      runUpstreamCli(["diff"], { home, exec: async () => ({ error: Object.assign(new Error("t"), { killed: true, signal: "SIGTERM" }), stdout: "", stderr: "" }) }),
      { code: "DESIGNMD_TIMEOUT" }
    );
    await assert.rejects(
      runUpstreamCli(["diff"], { home, exec: async () => ({ error: Object.assign(new Error("big"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }), stdout: "", stderr: "" }) }),
      { code: "UPSTREAM_PARSE_ERROR" }
    );
    await assert.rejects(
      runUpstreamCli(["export"], { home, exec: async () => ({ error: Object.assign(new Error("x"), { code: 1 }), stdout: "", stderr: "boom" }) }),
      (e) => e.code === "UPSTREAM_PARSE_ERROR" && /boom/.test(e.message)
    );
    const tolerated = await runUpstreamCli(["diff"], {
      home,
      allowNonZero: true,
      exec: async () => ({ error: Object.assign(new Error("x"), { code: 1 }), stdout: '{"tokens":{}}', stderr: "" }),
    });
    assert.equal(tolerated, '{"tokens":{}}');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* Adapter: setup audit / license policy (npm mocked, clock injected)  */
/* ------------------------------------------------------------------ */

const ZOD_AUDIT = {
  vulnerabilities: {
    zod: {
      severity: "high",
      via: [{ source: 1, name: "zod", title: "Memory exhaustion", url: "https://github.com/advisories/GHSA-mrhx-c7xc-m3w5", severity: "high" }],
    },
    "@google/design.md": { severity: "high", via: ["zod"] },
  },
  metadata: { vulnerabilities: { high: 2, critical: 0 } },
};

test("evaluateAudit allowlists only GHSA-mrhx-c7xc-m3w5 until 2027-01-31, then fails closed", () => {
  assert.equal(evaluateAudit(ZOD_AUDIT, { now: new Date("2026-12-06T00:00:00Z") }).pass, true);
  assert.equal(evaluateAudit(ZOD_AUDIT, { now: new Date("2027-01-31T23:00:00Z") }).pass, true);
  const expired = evaluateAudit(ZOD_AUDIT, { now: new Date("2027-02-01T00:00:00Z") });
  assert.equal(expired.pass, false);
  assert.equal(expired.blocking[0].expired, true);
  const other = structuredClone(ZOD_AUDIT);
  other.vulnerabilities.foo = { severity: "critical", via: [{ name: "foo", url: "https://github.com/advisories/GHSA-aaaa-bbbb-cccc", severity: "critical" }] };
  assert.deepEqual(evaluateAudit(other, { now: new Date("2026-12-06T00:00:00Z") }).blocking.map((b) => b.id), ["GHSA-aaaa-bbbb-cccc"]);
  const moderate = {
    vulnerabilities: { m: { severity: "moderate", via: [{ url: "https://github.com/advisories/GHSA-1111-2222-3333", severity: "moderate" }] } },
    metadata: { vulnerabilities: { moderate: 1, high: 0, critical: 0 } },
  };
  assert.equal(evaluateAudit(moderate, { now: new Date("2026-12-06T00:00:00Z") }).pass, true);
  assert.equal(evaluateAudit({ vulnerabilities: {}, metadata: { vulnerabilities: { high: 1 } } }).pass, false);
  // QA B2 remediation (qa-report.md B2): malformed/empty/error npm audit JSON must fail closed, never pass.
  assert.equal(evaluateAudit({}).pass, false);
  assert.equal(
    evaluateAudit({ message: "request failed, reason: connect ECONNREFUSED 127.0.0.1:1", error: { summary: "", detail: "" } }).pass,
    false
  );
});

test("evaluateLicenses accepts the committed lock and rejects disallowed licenses", () => {
  const lock = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../resources/designmd/package-lock.json"), "utf8"));
  const legacyFormat = (key) => (key === "node_modules/format" ? { licenses: [{ type: "MIT", url: "http://sjs.mit-license.org" }] } : null);
  assert.equal(evaluateLicenses(lock, { readLicenseFile: () => "Apache License", readPackageJson: legacyFormat }).pass, true);
  assert.deepEqual(evaluateLicenses(lock, { readLicenseFile: () => "Apache License" }).violations, [{ package: "node_modules/format", license: null }]);
  assert.equal(evaluateLicenses(lock, { readLicenseFile: () => "", readPackageJson: legacyFormat }).pass, false);
  const gpl = { packages: { "": {}, "node_modules/x": { license: "GPL-3.0" } } };
  assert.deepEqual(evaluateLicenses(gpl).violations, [{ package: "node_modules/x", license: "GPL-3.0" }]);
});

test("runSetup: npm ci + integrity + audit with injected clock (npm mocked, no network)", async () => {
  const run = async (nowIso) => {
    const home = tmpDir("cf-dm-setup-");
    const calls = [];
    const exec = async (file, args) => {
      calls.push(args.slice(0, 2).join(" "));
      if (args[0] === "ci") {
        assert.deepEqual(args, ["ci", "--prefix", home, "--ignore-scripts", "--no-audit", "--no-fund"]);
        const realLock = fs.readFileSync(path.join(home, "package-lock.json"), "utf8");
        fakeCache(home);
        fs.mkdirSync(path.join(home, "node_modules", "format"), { recursive: true });
        fs.writeFileSync(path.join(home, "node_modules", "format", "package.json"), JSON.stringify({ licenses: [{ type: "MIT" }] }));
        fs.writeFileSync(path.join(home, "package-lock.json"), realLock);
        return { error: null, stdout: "", stderr: "" };
      }
      return { error: Object.assign(new Error("audit"), { code: 1 }), stdout: JSON.stringify(ZOD_AUDIT), stderr: "" };
    };
    try {
      return { res: await runSetup({ home, exec, now: () => new Date(nowIso) }), calls };
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  };
  const ok = await run("2026-12-06T00:00:00Z");
  assert.equal(ok.res.audit.allowlisted[0].id, "GHSA-mrhx-c7xc-m3w5");
  assert.deepEqual(ok.calls, ["ci --prefix", "audit --json"]);
  await assert.rejects(run("2027-02-01T00:00:00Z"), (e) => e.code === "DESIGNMD_INTEGRITY_MISMATCH" && /GHSA-mrhx/.test(e.message));
});

test("runSetup fails closed when npm audit returns an offline/network error JSON (QA B2)", async () => {
  const home = tmpDir("cf-dm-setup-offline-");
  const exec = async (_file, args) => {
    if (args[0] === "ci") {
      const realLock = fs.readFileSync(path.join(home, "package-lock.json"), "utf8");
      fakeCache(home);
      fs.mkdirSync(path.join(home, "node_modules", "format"), { recursive: true });
      fs.writeFileSync(path.join(home, "node_modules", "format", "package.json"), JSON.stringify({ licenses: [{ type: "MIT" }] }));
      fs.writeFileSync(path.join(home, "package-lock.json"), realLock);
      return { error: null, stdout: "", stderr: "" };
    }
    return {
      error: Object.assign(new Error("audit failed"), { code: 1 }),
      stdout: JSON.stringify({
        message: "request to https://registry.npmjs.org/-/npm/v1/security/audits/quick failed, reason: connect ECONNREFUSED 127.0.0.1:1",
        error: { summary: "", detail: "" },
      }),
      stderr: "",
    };
  };
  try {
    await assert.rejects(
      runSetup({ home, exec, now: () => new Date("2026-12-06T00:00:00Z") }),
      (e) => e.code === "DESIGNMD_INTEGRITY_MISMATCH" && /failing closed/i.test(e.message)
    );
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* Adapter: toModelJSON / normalizeDiff (mocked upstream)              */
/* ------------------------------------------------------------------ */

test("toModelJSON converts Maps to sorted objects, recovers refs by identity, and allowlists x-cf/onSurface findings", () => {
  const model = toModelJSON(mockLintReport({ extensions: MOCK_EXT }));
  assert.equal(model.name, "Mock Glass");
  assert.deepEqual(Object.keys(model.colors), ["on-surface", "on-surface-variant", "primary", "surface", "tertiary"]);
  assert.deepEqual(model.colors.primary, { hex: "#ffffff", r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(model.components.glass, {
    backgroundColor: { hex: "#ffffff33", r: 255, g: 255, b: 255, a: 0.2 },
    padding: "{spacing.pad}",
    rounded: "{rounded.lg}",
    textColor: "{colors.primary}",
  });
  assert.deepEqual(model.components.label, {
    height: "48px",
    onSurface: "glass",
    textColor: "{colors.on-surface-variant}",
    typography: "{typography.label-sm}",
  });
  assert.deepEqual(model.typography["label-sm"], { fontFamily: "Inter", fontSize: "12px", fontSizePx: 12, fontWeight: 600, lineHeight: "16px" });
  assert.deepEqual(model.rounded, { lg: "1rem" });
  assert.deepEqual(model.spacing, { pad: "20px" });
  assert.deepEqual(Object.keys(model.extensions), ["x-cf-backdrop", "x-cf-dark", "x-cf-elevation", "x-cf-semantic"]);
  assert.deepEqual(model.findings, [{ severity: "info", message: "summary", rule: "token-summary" }]);
  assert.equal(model.suppressedFindings.length, 2);
  assert.deepEqual(model.summary, { errors: 0, warnings: 0, infos: 1 });
  assert.equal(model.sections.length, 2);
  assert.throws(() => toModelJSON(null), { code: "UPSTREAM_PARSE_ERROR" });
  assert.throws(() => toModelJSON({}), { code: "UPSTREAM_PARSE_ERROR" });
});

test("normalizeDiff: BLOCK iff regression or deltaErrors > 0; removed tokens alone ship", () => {
  const base = (over) => ({
    tokens: { colors: { added: [], removed: [], modified: [] }, components: { added: [], removed: [], modified: [] } },
    findings: { delta: { errors: 0, warnings: 0 } },
    regression: false,
    ...over,
  });
  assert.deepEqual(normalizeDiff(base()), { verdict: "SHIP", regression: false, deltaErrors: 0, removedTokens: [], modifiedTokens: [], reasons: [] });
  const removed = normalizeDiff(base({ tokens: { colors: { removed: ["silver", "accent"], modified: ["primary"] } } }));
  assert.equal(removed.verdict, "SHIP");
  assert.deepEqual(removed.removedTokens, ["colors.accent", "colors.silver"]);
  assert.deepEqual(removed.modifiedTokens, ["colors.primary"]);
  const reg = normalizeDiff(base({ regression: true }));
  assert.equal(reg.verdict, "BLOCK");
  assert.equal(reg.reasons.length, 1);
  const errs = normalizeDiff(base({ findings: { delta: { errors: 2 } } }));
  assert.equal(errs.verdict, "BLOCK");
  assert.equal(errs.deltaErrors, 2);
  assert.throws(() => normalizeDiff({}), { code: "UPSTREAM_PARSE_ERROR" });
  assert.throws(() => normalizeDiff(null), { code: "UPSTREAM_PARSE_ERROR" });
});

/* ------------------------------------------------------------------ */
/* Bridge                                                              */
/* ------------------------------------------------------------------ */

test("bridge buildTokens: golden mapping (aliases, overrides, dark, backdrop, elevation, refs, rgba)", () => {
  const { tokens, warnings } = buildTokens(toModelJSON(mockLintReport({ extensions: MOCK_EXT })));
  assert.deepEqual(warnings, []);
  assert.deepEqual(tokens.primitive.color.primary, { $type: "color", $value: "#ffffff" });
  assert.deepEqual(tokens.primitive.typography["label-sm"], {
    $type: "typography",
    "font-family": { $type: "fontFamily", $value: "Inter" },
    "font-size": { $type: "dimension", $value: "12px" },
    "font-weight": { $type: "fontWeight", $value: "600" },
    "line-height": { $type: "dimension", $value: "16px" },
  });
  assert.deepEqual(tokens.primitive.radius, { lg: { $type: "dimension", $value: "1rem" } });
  assert.deepEqual(tokens.primitive.spacing, { pad: { $type: "dimension", $value: "20px" } });
  assert.deepEqual(tokens.semantic.color, {
    background: { $type: "color", $value: "{primitive.color.surface}" },
    foreground: { $type: "color", $value: "{primitive.color.on-surface}" },
    primary: { $type: "color", $value: "{primitive.color.primary}" },
    surface: { $type: "color", $value: "{primitive.color.surface}" },
    "muted-foreground": { $type: "color", $value: "{primitive.color.on-surface}" },
    ring: { $type: "color", $value: "{primitive.color.primary}" },
  });
  assert.deepEqual(tokens.component.glass, {
    backgroundColor: { $type: "color", $value: "rgba(255, 255, 255, 0.2)" },
    padding: { $type: "dimension", $value: "{primitive.spacing.pad}" },
    rounded: { $type: "dimension", $value: "{primitive.radius.lg}" },
    textColor: { $type: "color", $value: "{primitive.color.primary}" },
  });
  assert.deepEqual(tokens.component.label.typography["font-size"], { $type: "dimension", $value: "{primitive.typography.label-sm.font-size}" });
  assert.deepEqual(tokens.component.label.onSurface, { $value: "glass" });
  assert.deepEqual(tokens.component.elevation["glass-standard"], {
    blur: { $type: "dimension", $value: "20px" },
    fill: { $type: "color", $value: "rgba(11, 19, 38, 0.35)" },
    shadow: { $type: "shadow", $value: "0 8px 32px 0 rgba(0, 0, 0, 0.1)" },
  });
  assert.deepEqual(tokens.dark, { semantic: { color: { background: { $type: "color", $value: "#0b1326" } } } });
  assert.deepEqual(tokens.backdrop, { kind: "gradient", stops: ["#1e3a8a", "#7e22ce", "#db2777"] });

  // Determinism: sorted keys, 2-space, trailing newline, identical across runs.
  const text = serializeTokens(tokens);
  assert.equal(text, serializeTokens(buildTokens(toModelJSON(mockLintReport({ extensions: MOCK_EXT }))).tokens));
  assert.ok(text.endsWith("}\n"));
  const top = Object.keys(JSON.parse(text));
  assert.deepEqual(top, [...top].sort());
  assert.match(text, /^\{\n {2}"backdrop"/);

  // The bridged tokens compile: S2-equivalent failure for the white-0.2 glass and the label on it.
  assert.throws(() => compileTokens(tokens), (e) => e.code === "COMPOSITE_CONTRAST_FAIL" && /glass -> min 3\.5778/.test(e.message) && /label -> min 2\.1042/.test(e.message));
  assert.equal(colorValue({ r: 1, g: 2, b: 3, a: 1 }), "#010203");
  assert.equal(colorValue({ r: 1, g: 2, b: 3, a: 0.5 }), "rgba(1, 2, 3, 0.5)");
});

test("bridge EXTENSION_INVALID cases, UNKNOWN_CF_EXTENSION warning, UPSTREAM_LINT_ERROR", () => {
  const withExt = (ext) => toModelJSON(mockLintReport({ extensions: ext }));
  const invalidCases = [
    { "x-cf-backdrop": { kind: "gradient", stops: Array(13).fill("#000000") } },
    { "x-cf-backdrop": { kind: "gradient", stops: [] } },
    { "x-cf-backdrop": { kind: "gradient", stops: ["#fff"] } },
    { "x-cf-backdrop": { kind: "gradient", stops: ["#ffffff80"] } },
    { "x-cf-backdrop": { kind: "solid", stops: ["#000000", "#ffffff"] } },
    { "x-cf-backdrop": { kind: "sampled-image", stops: ["#000000"] } },
    { "x-cf-backdrop": { kind: "radial", stops: ["#000000"] } },
    { "x-cf-backdrop": { kind: "solid", stops: ["#000000"], extra: 1 } },
    { "x-cf-elevation": { a: { blur: "201px" } } },
    { "x-cf-elevation": { a: { blur: "20" } } },
    { "x-cf-elevation": { a: { fill: "hsl(0 0% 0%)" } } },
    { "x-cf-elevation": { a: { border: "1px solid red; } body {" } } },
    { "x-cf-elevation": { a: { shadow: "url(javascript:alert(1))" } } },
    { "x-cf-elevation": { a: { glow: "1px" } } },
    { "x-cf-elevation": { "bad key": { blur: "1px" } } },
    { "x-cf-elevation": { a: {} } },
    { "x-cf-semantic": { foreground: "{colors.nope}" } },
    { "x-cf-semantic": { foreground: "not-a-color" } },
    { "x-cf-dark": { "__proto__x": "#000000", "bad key": "#000" } },
  ];
  for (const ext of invalidCases) {
    assert.throws(() => buildTokens(withExt(ext)), (e) => ["EXTENSION_INVALID", "UPSTREAM_LINT_ERROR"].includes(e.code) && e.exitCode === 1, JSON.stringify(ext));
  }
  assert.throws(() => buildTokens(withExt({ "x-cf-semantic": { foreground: "{colors.nope}" } })), { code: "UPSTREAM_LINT_ERROR" });
  assert.throws(() => buildTokens(withExt({ "x-cf-semantic": { foreground: "nope" } })), { code: "EXTENSION_INVALID" });
  assert.equal(buildTokens(withExt({ "x-cf-backdrop": { kind: "solid", stops: ["#000000"] } })).tokens.backdrop.kind, "solid");
  assert.equal(buildTokens(withExt({ "x-cf-backdrop": { kind: "sampled-image", stops: ["#000000", "#FFFFFF"] } })).tokens.backdrop.stops[1], "#ffffff");

  const { warnings } = buildTokens(withExt({ "x-cf-mystery": { a: 1 } }));
  assert.deepEqual(warnings.map((w) => w.code), ["UNKNOWN_CF_EXTENSION"]);

  const errModel = toModelJSON(mockLintReport({ findings: [{ severity: "error", path: "colors.x", message: "bad", rule: "broken-ref" }] }));
  assert.throws(() => buildTokens(errModel), { code: "UPSTREAM_LINT_ERROR" });
  const warnOnly = toModelJSON(mockLintReport({ findings: [{ severity: "warning", path: "colors.x", message: "meh", rule: "contrast-ratio" }] }));
  assert.ok(buildTokens(warnOnly).tokens.primitive);
});

test("bridge runBridge writes deterministic tokens, --check detects drift, --out confined (mocked upstream)", async () => {
  const cwd = tmpDir("cf-dm-bridge-");
  const home = fakeCache(tmpDir("cf-dm-bridge-home-"));
  try {
    fs.writeFileSync(path.join(cwd, "DESIGN.md"), "---\nname: Mock\n---\n");
    const importer = mockImporter(mockLintReport({ extensions: MOCK_EXT }));
    const opts = { file: "DESIGN.md", out: "design/tokens.json", check: false };
    const w = await runBridge(opts, { cwd, home, importer });
    assert.equal(w.written, true);
    const first = fs.readFileSync(path.join(cwd, "design/tokens.json"), "utf8");
    assert.equal((await runBridge({ ...opts, check: true }, { cwd, home, importer })).status, "PASS");
    fs.writeFileSync(path.join(cwd, "design/tokens.json"), first.replace("#ffffff", "#fffffe"));
    const drift = await runBridge({ ...opts, check: true }, { cwd, home, importer });
    assert.equal(drift.status, "FAIL");
    assert.equal(drift.code, "TOKENS_DRIFT");
    assert.equal(fs.readFileSync(path.join(cwd, "design/tokens.json"), "utf8").includes("#fffffe"), true, "--check never writes");
    await runBridge(opts, { cwd, home, importer });
    assert.equal(fs.readFileSync(path.join(cwd, "design/tokens.json"), "utf8"), first);
    await assert.rejects(runBridge({ ...opts, out: "../escape.json" }, { cwd, home, importer }), { code: "PATH_OUTSIDE_WORKSPACE" });
    assert.throws(() => parseBridgeArgs(["--file", "a"]), { code: "CONFIG_ERROR" });
    assert.throws(() => parseBridgeArgs(["--file", "a", "--out", "b", "--x"]), { code: "CONFIG_ERROR" });
    assert.equal(parseBridgeArgs(["--file", "a", "--out", "b", "--check"]).check, true);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* generate-tokens: parseColor / compositing / composite contrast      */
/* ------------------------------------------------------------------ */

test("parseColor matrix including invalid inputs", () => {
  assert.deepEqual(parseColor("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor("#0B1326"), { r: 11, g: 19, b: 38, a: 1 });
  assert.deepEqual(parseColor("#ffffff33"), { r: 255, g: 255, b: 255, a: 0x33 / 255 });
  assert.deepEqual(parseColor("rgb(1, 2, 3)"), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepEqual(parseColor("rgba(11, 19, 38, 0.35)"), { r: 11, g: 19, b: 38, a: 0.35 });
  assert.deepEqual(parseColor("rgba(0,0,0,.1)"), { r: 0, g: 0, b: 0, a: 0.1 });
  assert.deepEqual(parseColor("RGBA(255 255 255 / 20%)"), { r: 255, g: 255, b: 255, a: 0.2 });
  assert.deepEqual(parseColor("  rgb(10 20 30)  "), { r: 10, g: 20, b: 30, a: 1 });
  for (const bad of ["transparent", "#12", "#1234", "#12345", "#gggggg", "rgb(300, 0, 0)", "rgba(0,0,0,2)", "rgba(0,0,0,-1)", "rgb(0,0)", "hsl(0 0% 0%)", "", "var(--x)", 42, null, undefined]) {
    assert.throws(() => parseColor(bad), Error, String(bad));
  }
});

test("compositeOver and sampleBackdrop golden values", () => {
  const blended = compositeOver({ r: 255, g: 255, b: 255, a: 0.2 }, { r: 219, g: 39, b: 119 });
  for (const [k, v] of Object.entries({ r: 226.2, g: 82.2, b: 146.2 })) assert.ok(Math.abs(blended[k] - v) < 1e-9, k);
  assert.equal(blended.a, 1);
  assert.deepEqual(compositeOver({ r: 1, g: 2, b: 3, a: 1 }, { r: 9, g: 9, b: 9 }), { r: 1, g: 2, b: 3, a: 1 });
  assert.deepEqual(compositeOver({ r: 1, g: 2, b: 3, a: 0 }, { r: 9, g: 9, b: 9 }), { r: 9, g: 9, b: 9, a: 1 });
  const s = sampleBackdrop(GOLDEN.backdropStops, GOLDEN.algorithm.samplesPerSegment);
  assert.equal(s.length, 2 * 16 + 1);
  assert.deepEqual(s[0], { r: 30, g: 58, b: 138, a: 1 });
  assert.deepEqual(s[16], { r: 126, g: 34, b: 206, a: 1 });
  assert.deepEqual(s[32], { r: 219, g: 39, b: 119, a: 1 });
  assert.deepEqual(s[8], { r: 78, g: 46, b: 172, a: 1 });
  assert.deepEqual(s[1], { r: 30 + (96 / 16), g: 58 - 24 / 16, b: 138 + 68 / 16, a: 1 });
  assert.equal(sampleBackdrop(["#000000"]).length, 1);
  assert.throws(() => sampleBackdrop([]));
  assert.throws(() => sampleBackdrop(["#000000", "#ffffff"], 0));
});

test("composite contrast reproduces every shared golden vector (composite-golden.json)", () => {
  const backdrop = { kind: "gradient", stops: GOLDEN.backdropStops };
  for (const v of GOLDEN.vectors) {
    const fill = parseColor(v.fillHex);
    const res = checkCompositeContrast(
      { c: { backgroundColor: `rgba(${fill.r}, ${fill.g}, ${fill.b}, ${v.alpha})`, textColor: v.textHex } },
      backdrop
    );
    assert.equal(res.results.length, 1, v.id);
    const r = res.results[0];
    near(r.minRatio, v.minRatio, v.id);
    assert.equal(r.worstBackdropHex, v.worstBackdropHex, v.id);
    assert.equal(r.pass, v.pass, v.id);
    assert.equal(r.threshold, GOLDEN.algorithm.normalThreshold);
  }
});

function fixtureTokens({ fill, labelText, labelTypo = { "font-size": "12px", "font-weight": "600" }, backdrop = true }) {
  const t = {
    primitive: { color: { white: { $value: "#ffffff" }, label: { $value: labelText } } },
    component: {
      "glass-card-standard": { backgroundColor: { $value: fill.standard }, textColor: { $value: "{primitive.color.white}" } },
      "glass-card-elevated": { backgroundColor: { $value: fill.elevated }, textColor: { $value: "{primitive.color.white}" } },
      "metric-label": {
        textColor: { $value: "{primitive.color.label}" },
        onSurface: { $value: "glass-card-elevated" },
        typography: Object.fromEntries(Object.entries(labelTypo).map(([k, v]) => [k, { $value: v }])),
      },
      "list-item": { backgroundColor: { $value: "rgba(0, 0, 0, 0)" } },
    },
  };
  if (backdrop) t.backdrop = { kind: "gradient", stops: ["#1E3A8A", "#7E22CE", "#DB2777"] };
  return t;
}

test("S2 thresholds: white-0.2 glass 3.58 and label-on-elevated fail with COMPOSITE_CONTRAST_FAIL", () => {
  const tokens = fixtureTokens({ fill: { standard: "rgba(255, 255, 255, 0.1)", elevated: "rgba(255, 255, 255, 0.2)" }, labelText: "#E2E8F0" });
  let err;
  try {
    compileTokens(tokens);
  } catch (e) {
    err = e;
  }
  assert.ok(err, "must fail");
  assert.equal(err.code, "COMPOSITE_CONTRAST_FAIL");
  const by = Object.fromEntries(err.compositeResults.map((r) => [r.component, r]));
  assert.ok(Math.abs(by["glass-card-elevated"].minRatio - 3.58) <= 0.02);
  assert.ok(Math.abs(by["metric-label"].minRatio - 2.9) <= 0.02, `silver label ${by["metric-label"].minRatio}`);
  near(by["glass-card-standard"].minRatio, 4.1013);
  assert.equal(by["metric-label"].pass, false);
  assert.ok(!("list-item" in by), "translucent fill without textColor is skipped");
});

test("S3 thresholds: ink fill rgba(11,19,38,0.35) passes (white 8.13, silver 6.60)", () => {
  const ink = "rgba(11, 19, 38, 0.35)";
  const out = compileTokens(fixtureTokens({ fill: { standard: ink, elevated: ink }, labelText: "#E2E8F0" }));
  const by = Object.fromEntries(out.compositeResults.map((r) => [r.component, r]));
  assert.ok(Math.abs(by["glass-card-elevated"].minRatio - 8.13) <= 0.02);
  assert.ok(Math.abs(by["metric-label"].minRatio - 6.6) <= 0.02);
  assert.ok(out.compositeResults.every((r) => r.pass));
  assert.ok(out.css.includes("--glass-card-elevated-backgroundColor: rgba(11, 19, 38, 0.35);"), "rgba passes the CSS sanitizer");
});

test("MISSING_BACKDROP fails closed; --skip-contrast skips; no-textColor translucent fills never need a backdrop", () => {
  const tokens = fixtureTokens({ fill: { standard: "rgba(255, 255, 255, 0.1)", elevated: "rgba(255, 255, 255, 0.2)" }, labelText: "#E2E8F0", backdrop: false });
  assert.throws(() => compileTokens(tokens), (e) => e.code === "MISSING_BACKDROP" && /glass-card-elevated/.test(e.message));
  assert.equal(compileTokens(tokens, { skipContrast: true }).compositeResults.length, 0);
  const onlyDecor = { component: { chip: { backgroundColor: { $value: "rgba(0, 0, 0, 0.2)" } } } };
  assert.deepEqual(compileTokens(onlyDecor).compositeResults, []);
  assert.throws(() => compileTokens({ ...onlyDecor, backdrop: { kind: "gradient", stops: ["#fff"] } }), /BACKDROP_INVALID/);
  assert.throws(() => compileTokens({ ...onlyDecor, backdrop: { kind: "solid", stops: ["#000000", "#111111"] } }), /BACKDROP_INVALID/);
});

test("large-text threshold: >= 24px, or >= 18.66px at weight >= 700, uses 3.0", () => {
  const backdrop = { kind: "gradient", stops: GOLDEN.backdropStops };
  const glass = (typography) => ({ c: { backgroundColor: "rgba(255, 255, 255, 0.2)", textColor: "#ffffff", typography } });
  const at = (typo) => checkCompositeContrast(glass(typo), backdrop).results[0];
  assert.equal(at({ fontSize: "24px", fontWeight: "400" }).threshold, 3);
  assert.equal(at({ fontSize: "24px", fontWeight: "400" }).pass, true);
  assert.equal(at({ fontSize: "1.5rem" }).threshold, 3);
  assert.equal(at({ fontSize: "18.66px", fontWeight: "700" }).threshold, 3);
  assert.equal(at({ fontSize: "18.66px", fontWeight: "600" }).threshold, 4.5);
  assert.equal(at({ fontSize: "23px", fontWeight: "400" }).pass, false);
  assert.equal(at(undefined).threshold, 4.5);
  const named = checkCompositeContrast({ c: { backgroundColor: "rgba(255, 255, 255, 0.2)", textColor: "#fff", typography: "display" } }, backdrop, { display: { fontSizePx: 84, fontWeight: 700 } });
  assert.equal(named.results[0].threshold, 3);
});

test("composite edge cases: unknown onSurface, translucent text, opaque host surface", () => {
  const backdrop = { kind: "solid", stops: ["#000000"] };
  const unknown = checkCompositeContrast({ l: { textColor: "#fff", onSurface: "ghost" } }, backdrop);
  assert.match(unknown.errors[0], /ONSURFACE_UNKNOWN/);
  assert.throws(() => compileTokens({ component: { l: { textColor: { $value: "#ffffff" }, onSurface: { $value: "ghost" } } } }), /ONSURFACE_UNKNOWN/);
  const half = checkCompositeContrast({ c: { backgroundColor: "rgba(0, 0, 0, 0.5)", textColor: "rgba(255, 255, 255, 0.5)" } }, backdrop).results[0];
  // text 50% white over black -> 127.5 grey; ratio(grey, black)
  const lum = (((127.5 / 255 + 0.055) / 1.055) ** 2.4);
  near(half.minRatio, (lum + 0.05) / 0.05);
  const opaqueHost = checkCompositeContrast({ host: { backgroundColor: "#000000", textColor: "#ffffff" }, l: { textColor: "#777777", onSurface: "host" } }, null);
  assert.deepEqual(opaqueHost.missingBackdrop, []);
  assert.equal(opaqueHost.results.length, 1);
  assert.equal(opaqueHost.results[0].component, "l");
  assert.equal(opaqueHost.results[0].worstBackdropHex, null);
});

test("existing semantic contrast check does not crash on rgba semantic values", () => {
  const res = checkSemanticContrast({ "--color-foreground": "rgba(255, 255, 255, 0.5)", "--color-background": "#000000" }, "light");
  assert.deepEqual(res, { checked: [], failures: [] });
  const out = compileTokens({ semantic: { color: { foreground: { $value: "rgba(0, 0, 0, 0.8)" }, background: { $value: "#ffffff" } } } });
  assert.ok(out.css.includes("--color-foreground: rgba(0, 0, 0, 0.8);"));
});

test("S11: template compiles byte-identically to the pre-v3.3.0 compiler (both formats), backdrop key is inert", () => {
  const template = JSON.parse(fs.readFileSync(TEMPLATE_PATH, "utf8"));
  for (const format of ["css", "tailwind-v4"]) {
    const out = compileTokens(template, { format });
    assert.equal(crypto.createHash("sha256").update(out.css).digest("hex"), S11_BASELINE_SHA256[format], format);
    assert.deepEqual(out.compositeResults, []);
    const withBackdrop = compileTokens({ ...template, backdrop: { kind: "solid", stops: ["#000000"] } }, { format });
    assert.equal(withBackdrop.css, out.css);
  }
});

test("generate-tokens CLI --json reports compositeResults; PASS line lists composite surfaces", () => {
  const cwd = tmpDir("cf-dm-gen-");
  try {
    const bad = fixtureTokens({ fill: { standard: "rgba(255, 255, 255, 0.1)", elevated: "rgba(255, 255, 255, 0.2)" }, labelText: "#c4c7c8" });
    fs.writeFileSync(path.join(cwd, "bad.json"), JSON.stringify(bad));
    const r1 = spawnSync(process.execPath, [GENERATE, "--config", "bad.json", "--json"], { cwd, encoding: "utf8" });
    assert.equal(r1.status, 1);
    const j1 = JSON.parse(r1.stdout);
    assert.equal(j1.status, "FAIL");
    assert.equal(j1.code, "COMPOSITE_CONTRAST_FAIL");
    near(j1.compositeResults.find((r) => r.component === "metric-label").minRatio, 2.1042);
    const ink = "rgba(11, 19, 38, 0.35)";
    fs.writeFileSync(path.join(cwd, "ok.json"), JSON.stringify(fixtureTokens({ fill: { standard: ink, elevated: ink }, labelText: "#E2E8F0" })));
    const r2 = spawnSync(process.execPath, [GENERATE, "--config", "ok.json", "--out", "t.css"], { cwd, encoding: "utf8" });
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /3 composite surfaces verified \(glass-card-elevated 8\.1322:1, glass-card-standard 8\.1322:1, metric-label 6\.5966:1\)/);
    const r3 = spawnSync(process.execPath, [GENERATE, "--config", "ok.json", "--json"], { cwd, encoding: "utf8" });
    assert.equal(JSON.parse(r3.stdout).compositeResults.length, 3);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* validate-tokens --design-md (prose-literal lint)                    */
/* ------------------------------------------------------------------ */

test("normalizeColorLiteral / extractColorLiterals", () => {
  assert.equal(normalizeColorLiteral("#FFF"), "#ffffff");
  assert.equal(normalizeColorLiteral("#E2E8F0"), "#e2e8f0");
  assert.equal(normalizeColorLiteral("#ffffffff"), "#ffffff");
  assert.equal(normalizeColorLiteral("#0003"), "rgba(0,0,0,0.2)");
  assert.equal(normalizeColorLiteral("rgba(0, 0, 0, 0.1)"), "rgba(0,0,0,0.1)");
  assert.equal(normalizeColorLiteral("rgba(0,0,0,0.12345)"), "rgba(0,0,0,0.123)");
  assert.equal(normalizeColorLiteral("rgb(255, 255, 255)"), "#ffffff");
  assert.equal(normalizeColorLiteral("rgba(r, g, b, a)"), null);
  const lits = extractColorLiterals("Use #1E3A8A, `rgba(255, 255, 255, 0.2)`, &#123; ##abc #features #abcdefg and rgba(0,0,0,0.15).");
  assert.deepEqual(lits.map((l) => l.literal), ["#1e3a8a", "rgba(255,255,255,0.2)", "rgba(0,0,0,0.15)"]);
});

test("prose lint: inline code scanned, fenced code + front matter excluded, ignore-line honoured, line numbers", () => {
  const content = [
    "---", // 1
    "colors:", // 2
    '  ink: "#123456"', // 3
    "---", // 4
    "", // 5
    "## Colors", // 6
    "", // 7
    "Text uses #FFFFFF and `#e2e8f0`.", // 8
    "```css", // 9
    ".x { color: #abcdef; }", // 10
    "```", // 11
    "Shadow rgba(0, 0, 0, 0.15) <!-- tokens-ignore-line -->", // 12
    "Border rgba(255,255,255,0.2) and #999.", // 13
    "~~~", // 14
    "#777777", // 15
    "~~~", // 16
  ].join("\n");
  const sections = [
    { heading: "", content: content.split("\n").slice(0, 5).join("\n") },
    { heading: "Colors", content: content.split("\n").slice(5).join("\n") },
  ];
  const index = buildTokenColorIndex({
    colors: { primary: { hex: "#ffffff", r: 255, g: 255, b: 255, a: 1 } },
    components: {},
    extensions: { "x-cf-elevation": { a: { border: "1px solid rgba(255, 255, 255, 0.2)" } } },
  });
  const findings = scanDesignMdProse(content, sections, index);
  assert.deepEqual(
    findings.map((f) => [f.code, f.section, f.literal, f.line]),
    [
      ["UNTOKENIZED_PROSE_LITERAL", "Colors", "#e2e8f0", 8],
      ["UNTOKENIZED_PROSE_LITERAL", "Colors", "#999999", 13],
    ]
  );
  assert.deepEqual(scanDesignMdProse("", [], index), []);
});

test("token index includes colors, component ColorJSON values and literals embedded in x-cf composite strings", () => {
  const model = toModelJSON(mockLintReport({ extensions: MOCK_EXT }));
  const idx = buildTokenColorIndex(model);
  for (const lit of ["#ffffff", "#0b1326", "rgba(255,255,255,0.2)", "rgba(11,19,38,0.35)", "rgba(0,0,0,0.1)", "#1e3a8a", "#db2777"]) {
    assert.ok(idx.has(lit), lit);
  }
  assert.equal(idx.has("#e2e8f0"), false);
});

test("validate-tokens parseArgs accepts --design-md alongside --dir", () => {
  const o = parseValArgs(["--design-md", "DESIGN.md", "--dir", "src", "--json"]);
  assert.equal(o.designMd, "DESIGN.md");
  assert.equal(o.dir, "src");
  assert.throws(() => parseValArgs(["--design-md"]), /Missing value for --design-md/);
});

/* ------------------------------------------------------------------ */
/* A1 + opt-in real-upstream integration (CF_DESIGNMD_INTEGRATION=1)   */
/* ------------------------------------------------------------------ */

test("A1: `spec --rules` returns JSON with >= 1 rule from the pinned cache", { skip: !CACHE_INSTALLED && "pinned cache not installed" }, () => {
  const res = spawnSync(process.execPath, [ADAPTER, "spec", "--rules"], { encoding: "utf8", timeout: 30000 });
  assert.equal(res.status, 0, res.stderr);
  const json = JSON.parse(res.stdout);
  assert.ok(Array.isArray(json.rules) && json.rules.length >= 1);
  assert.ok(json.rules.some((r) => r.name === "broken-ref"));
});

function pipeline(fixture) {
  const cwd = tmpDir("cf-dm-int-");
  fs.copyFileSync(path.join(FIXTURES, fixture), path.join(cwd, "DESIGN.md"));
  const bridge = spawnSync(process.execPath, [BRIDGE, "--file", "DESIGN.md", "--out", "design/tokens.json"], { cwd, encoding: "utf8", timeout: 30000 });
  const check = spawnSync(process.execPath, [BRIDGE, "--file", "DESIGN.md", "--out", "design/tokens.json", "--check"], { cwd, encoding: "utf8", timeout: 30000 });
  const gen = spawnSync(process.execPath, [GENERATE, "--config", "design/tokens.json", "--json"], { cwd, encoding: "utf8", timeout: 30000 });
  const prose = spawnSync(process.execPath, [VALIDATE, "--design-md", "DESIGN.md", "--json"], { cwd, encoding: "utf8", timeout: 30000 });
  fs.rmSync(cwd, { recursive: true, force: true });
  return { bridge, check, gen: { status: gen.status, json: JSON.parse(gen.stdout) }, prose: { status: prose.status, json: JSON.parse(prose.stdout) } };
}

test("integration: atmospheric-glass.DESIGN.md -> bridge -> generate exits 1 COMPOSITE_CONTRAST_FAIL (S2)", { skip: !INTEGRATION && "set CF_DESIGNMD_INTEGRATION=1" }, () => {
  const r = pipeline("atmospheric-glass.DESIGN.md");
  assert.equal(r.bridge.status, 0, r.bridge.stderr);
  assert.equal(r.check.status, 0, r.check.stderr);
  assert.equal(r.gen.status, 1);
  assert.equal(r.gen.json.code, "COMPOSITE_CONTRAST_FAIL");
  const by = Object.fromEntries(r.gen.json.compositeResults.map((x) => [x.component, x]));
  for (const [name, ratio] of Object.entries(GOLDEN.fixtures["atmospheric-glass.DESIGN.md"].failures)) {
    near(by[name].minRatio, ratio, name);
    assert.equal(by[name].pass, false, name);
  }
  assert.ok(Math.abs(by["glass-card-elevated"].minRatio - 3.58) <= 0.02);
  assert.equal(r.prose.status, 1);
  assert.deepEqual(r.prose.json.designMd.findings.map((f) => f.literal), ["#e2e8f0", "rgba(0,0,0,0.15)", "rgba(0,0,0,0.1)"]);
});

test("integration: atmospheric-glass.fixed.DESIGN.md passes (S3) with 0 prose findings", { skip: !INTEGRATION && "set CF_DESIGNMD_INTEGRATION=1" }, () => {
  const r = pipeline("atmospheric-glass.fixed.DESIGN.md");
  assert.equal(r.bridge.status, 0, r.bridge.stderr);
  assert.equal(r.gen.status, 0, JSON.stringify(r.gen.json));
  const by = Object.fromEntries(r.gen.json.compositeResults.map((x) => [x.component, x]));
  near(by["glass-card-elevated"].minRatio, GOLDEN.fixtures["atmospheric-glass.fixed.DESIGN.md"].minima["white-on-ink"]);
  near(by["metric-label"].minRatio, GOLDEN.fixtures["atmospheric-glass.fixed.DESIGN.md"].minima["metric-label(silver)"]);
  assert.ok(Math.abs(by["glass-card-elevated"].minRatio - 8.13) <= 0.02 && Math.abs(by["metric-label"].minRatio - 6.6) <= 0.02);
  assert.equal(r.prose.status, 0);
  assert.equal(r.prose.json.designMd.findings.length, 0);
});

test("integration: upstream verbatim fixture -> MISSING_BACKDROP and >= 5 UNTOKENIZED_PROSE_LITERAL (S4)", { skip: !INTEGRATION && "set CF_DESIGNMD_INTEGRATION=1" }, () => {
  const r = pipeline("atmospheric-glass.upstream.DESIGN.md");
  const exp = GOLDEN.fixtures["atmospheric-glass.upstream.DESIGN.md"];
  assert.equal(r.bridge.status, 0, r.bridge.stderr);
  assert.equal(r.gen.status, exp.expectExit);
  assert.equal(r.gen.json.code, exp.expectCode);
  assert.equal(r.prose.status, 1);
  const lits = r.prose.json.designMd.findings.map((f) => f.literal);
  assert.ok(lits.length >= exp.expectProseFindingsMin);
  assert.deepEqual(lits, exp.expectUntokenizedLiterals);
  assert.ok(r.prose.json.designMd.findings.every((f) => Number.isInteger(f.line) && f.line > 0));
});

test("integration: adapter model/lint/diff/export against the real upstream", { skip: !INTEGRATION && "set CF_DESIGNMD_INTEGRATION=1" }, () => {
  const cwd = tmpDir("cf-dm-int2-");
  try {
    for (const f of ["atmospheric-glass.DESIGN.md", "atmospheric-glass.fixed.DESIGN.md"]) fs.copyFileSync(path.join(FIXTURES, f), path.join(cwd, f));
    const run = (...args) => spawnSync(process.execPath, [ADAPTER, ...args], { cwd, encoding: "utf8", timeout: 60000 });
    const model = JSON.parse(run("model", "--file", "atmospheric-glass.DESIGN.md").stdout);
    assert.equal(model.name, "Atmospheric Glass");
    assert.deepEqual(model.extensions["x-cf-backdrop"].stops, ["#1E3A8A", "#7E22CE", "#DB2777"]);
    assert.equal(model.components["metric-label"].onSurface, "glass-card-elevated");
    assert.equal(model.components["glass-card-elevated"].textColor, "{colors.primary}");
    assert.ok(model.suppressedFindings.some((f) => f.path === "components.metric-label.onSurface"));
    assert.equal(model.summary.errors, 0);
    assert.equal(run("lint", "--file", "atmospheric-glass.DESIGN.md").status, 0);
    const block = run("diff", "--base", "atmospheric-glass.fixed.DESIGN.md", "--head", "atmospheric-glass.DESIGN.md");
    assert.equal(block.status, 1);
    assert.equal(JSON.parse(block.stdout).verdict, "BLOCK");
    assert.deepEqual(JSON.parse(block.stdout).removedTokens, ["colors.silver"]);
    const ship = run("diff", "--base", "atmospheric-glass.DESIGN.md", "--head", "atmospheric-glass.fixed.DESIGN.md");
    assert.equal(ship.status, 0, ship.stderr);
    assert.equal(JSON.parse(ship.stdout).verdict, "SHIP");
    const css = run("export", "--file", "atmospheric-glass.fixed.DESIGN.md", "--format", "css-vars");
    assert.equal(css.status, 0, css.stderr);
    assert.match(css.stdout, /--color-surface: #0b1326;/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
