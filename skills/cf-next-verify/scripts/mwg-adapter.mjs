#!/usr/bin/env node
/**
 * Modern Web Guidance Pinned Upstream Adapter (Zero Dependencies, ADR-0016)
 *
 * Reaches `modern-web-guidance@1.0.4` through a pinned, integrity-checked,
 * out-of-repo cache with DISABLE_TELEMETRY=1 forced on every child invocation.
 *
 * Usage:
 *   node mwg-adapter.mjs setup
 *   node mwg-adapter.mjs search      --query "<2-5 words>" [--json]
 *   node mwg-adapter.mjs retrieve    --ids "<id1,id2>" [--json]
 *   node mwg-adapter.mjs legacy-scan --target <rel-path> [--mode warn|strict] [--json]
 *
 * Exit codes: 0 PASS / 1 FAIL / 2 CONFIG_ERROR. Errors: stderr JSON {code, message}.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MWG_VERSION = "1.0.4";
export const MWG_PACKAGE = "modern-web-guidance";
export const MWG_INTEGRITY =
  "sha512-OudeK9K1TMmHc9v7eEwX7oULGeEzwQXry2JKNeLdqcLuWrqHCx5zyt+vTFX35PPBXsN4ym/45JQ+HWgdFiWSPA==";
export const MWG_MIN_NODE_MAJOR = 22;
export const MWG_TIMEOUT_MS = 30_000;
export const MWG_MAX_STDOUT = 4 * 1024 * 1024;
export const SETUP_TIMEOUT_MS = 180_000;
export const ALLOWED_SCAN_MODES = new Set(["warn", "strict"]);
export const ALLOWED_LICENSES = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
]);

const IDS_RE = /^[a-z0-9-]+(?:,[a-z0-9-]+){0,9}$/;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RESOURCES_DIR = path.resolve(__dirname, "../resources/mwg");
const SETUP_HINT = "node skills/cf-next-verify/scripts/mwg-adapter.mjs setup";

export class MwgAdapterError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.name = "MwgAdapterError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

/* ------------------------------------------------------------------ */
/* Cache location, installation & integrity                           */
/* ------------------------------------------------------------------ */

export function resolveHome(env = process.env) {
  if (env.CF_MWG_HOME) return path.resolve(env.CF_MWG_HOME);
  const base = env.XDG_CACHE_HOME
    ? path.resolve(env.XDG_CACHE_HOME)
    : path.join(os.homedir(), ".cache");
  return path.join(base, "code-factory", "mwg", MWG_VERSION);
}

export function upstreamPaths(home) {
  const pkg = path.join(home, "node_modules", MWG_PACKAGE);
  return {
    pkg,
    cli: path.join(pkg, "skills", MWG_PACKAGE, "modern-web.mjs"),
    pkgJson: path.join(pkg, "package.json"),
    lock: path.join(home, "package-lock.json"),
  };
}

/** Checks Node.js major version before running upstream CLI (which requires >= 22). */
export function assertNodeVersion(versionStr = process.versions.node) {
  const major = Number(String(versionStr || "").split(".")[0]);
  if (!Number.isFinite(major) || major < MWG_MIN_NODE_MAJOR) {
    throw new MwgAdapterError(
      "MWG_NODE_VERSION_TOO_OLD",
      `${MWG_PACKAGE}@${MWG_VERSION} requires Node.js >= ${MWG_MIN_NODE_MAJOR} (current: ${versionStr}).`
    );
  }
}

/** Verifies pinned lockfile integrity, version, and zero third-party deps. */
export function verifyInstall(home) {
  const p = upstreamPaths(home);
  if (!fs.existsSync(p.cli) || !fs.existsSync(p.lock)) {
    throw new MwgAdapterError(
      "MWG_NOT_INSTALLED",
      `${MWG_PACKAGE}@${MWG_VERSION} is not installed at ${home}. Run (human-approved): ${SETUP_HINT}`
    );
  }
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(p.lock, "utf8"));
  } catch {
    throw new MwgAdapterError("MWG_INTEGRITY_MISMATCH", `Unreadable lock file: ${p.lock}`);
  }
  const pkgs = lock?.packages && typeof lock.packages === "object" ? lock.packages : {};
  const pkgKeys = Object.keys(pkgs);
  if (pkgKeys.some((k) => k !== "" && k !== `node_modules/${MWG_PACKAGE}`)) {
    throw new MwgAdapterError(
      "MWG_INTEGRITY_MISMATCH",
      `Unexpected third-party packages in ${p.lock}. Delete cache and re-run: ${SETUP_HINT}`
    );
  }
  const entry = pkgs[`node_modules/${MWG_PACKAGE}`];
  if (!entry || entry.integrity !== MWG_INTEGRITY || entry.version !== MWG_VERSION) {
    throw new MwgAdapterError(
      "MWG_INTEGRITY_MISMATCH",
      `Pinned integrity/version mismatch for ${MWG_PACKAGE} in ${p.lock}. Delete cache and re-run: ${SETUP_HINT}`
    );
  }
  let installed;
  try {
    installed = JSON.parse(fs.readFileSync(p.pkgJson, "utf8"));
  } catch {
    installed = null;
  }
  if (!installed || installed.name !== MWG_PACKAGE || installed.version !== MWG_VERSION) {
    throw new MwgAdapterError(
      "MWG_INTEGRITY_MISMATCH",
      `Installed ${MWG_PACKAGE} package/version does not match ${MWG_VERSION}. Re-run: ${SETUP_HINT}`
    );
  }
  return p;
}

/* ------------------------------------------------------------------ */
/* Path confinement & argument validation                             */
/* ------------------------------------------------------------------ */

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Resolves `targetPath` via realpathSync and confines it to `cwd`. */
export function confinePath(targetPath, { cwd = process.cwd() } = {}) {
  if (typeof targetPath !== "string" || targetPath.trim() === "" || targetPath.includes("\0")) {
    throw new MwgAdapterError("INVALID_ARGS", "A non-empty --target path is required.");
  }
  const root = fs.realpathSync(cwd);
  const abs = path.resolve(cwd, targetPath);
  if (!fs.existsSync(abs)) {
    throw new MwgAdapterError("INVALID_ARGS", `Target path not found: ${abs}`);
  }
  const real = fs.realpathSync(abs);
  if (!isInside(root, real)) {
    throw new MwgAdapterError(
      "PATH_OUTSIDE_WORKSPACE",
      `Target path resolves outside the workspace: ${targetPath}`
    );
  }
  return real;
}

/** Builds a zero-telemetry child environment (strips DEBUG_MWG_TELEMETRY). */
export function buildChildEnv(baseEnv = process.env) {
  const env = { ...baseEnv, DISABLE_TELEMETRY: "1" };
  delete env.DEBUG_MWG_TELEMETRY;
  return env;
}

/* ------------------------------------------------------------------ */
/* Process execution                                                  */
/* ------------------------------------------------------------------ */

function defaultExec(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) {
        if (err.killed || err.signal === "SIGTERM") {
          return reject(
            new MwgAdapterError("MWG_TIMEOUT", `${cmd} timed out after ${opts.timeout}ms.`)
          );
        }
        return resolve({
          code: typeof err.code === "number" ? err.code : 1,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? err.message ?? ""),
        });
      }
      resolve({ code: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

async function runCli(args, { home = resolveHome(), cwd = process.cwd(), exec = defaultExec, env = process.env } = {}) {
  assertNodeVersion();
  const paths = verifyInstall(home);
  const res = await exec(process.execPath, [paths.cli, ...args], {
    cwd,
    env: buildChildEnv(env),
    timeout: MWG_TIMEOUT_MS,
    maxBuffer: MWG_MAX_STDOUT,
  });
  return res;
}

/* ------------------------------------------------------------------ */
/* Normalization                                                      */
/* ------------------------------------------------------------------ */

function strList(raw) {
  return Array.isArray(raw) ? raw.filter((v) => typeof v === "string" && v.trim() !== "") : [];
}

/** Normalizes `modern-web.mjs legacy-scan --json` output into `MwgScanReport`. */
export function normalizeLegacyScan(rawJson, { target, mode }) {
  if (!rawJson || typeof rawJson !== "object" || !Array.isArray(rawJson.guides)) {
    throw new MwgAdapterError(
      "MWG_EXEC_ERROR",
      "Malformed legacy-scan JSON output from upstream CLI.",
      1
    );
  }
  const rules = [];
  let computedTotal = 0;

  for (const guide of rawJson.guides) {
    if (!guide || typeof guide !== "object") continue;
    const guideId = String(guide.guideId ?? "unknown");
    const guideRules = Array.isArray(guide.rules) ? guide.rules : [];
    for (const rule of guideRules) {
      if (!rule || typeof rule !== "object") continue;
      const rubric = rule.verifierRubric && typeof rule.verifierRubric === "object" ? rule.verifierRubric : {};
      const findings = (Array.isArray(rule.findings) ? rule.findings : [])
        .filter((f) => f && typeof f === "object")
        .map((f) => ({
          file: String(f.file ?? ""),
          line: Number.isInteger(f.line) ? f.line : 0,
          message: String(f.message ?? ""),
          lineContent: String(f.lineContent ?? ""),
        }));
      computedTotal += findings.length;
      rules.push({
        guideId,
        ruleId: String(rule.ruleId ?? `${guideId}/unknown`),
        summary: String(rule.summary ?? ""),
        verifierRubric: {
          keepWhen: strList(rubric.keepWhen),
          dropWhen: strList(rubric.dropWhen),
        },
        findings,
      });
    }
  }

  const totalFindings =
    Number.isInteger(rawJson.totalFindings) && rawJson.totalFindings >= 0
      ? Math.max(rawJson.totalFindings, computedTotal)
      : computedTotal;
  const status = totalFindings === 0 ? "PASS" : mode === "strict" ? "FAIL" : "WARN";

  return {
    adapterVersion: MWG_VERSION,
    telemetryDisabled: true,
    mode,
    status,
    target,
    scannedFileCount: Number(rawJson.scannedFileCount ?? 0),
    activeGuideCount: Number(rawJson.activeGuideCount ?? 0),
    activeRuleCount: Number(rawJson.activeRuleCount ?? 0),
    totalFindings,
    rules,
  };
}

/* ------------------------------------------------------------------ */
/* Commands                                                           */
/* ------------------------------------------------------------------ */

export async function runSetup({
  home = resolveHome(),
  resourcesDir = RESOURCES_DIR,
  exec = defaultExec,
  env = process.env,
  log = () => {},
} = {}) {
  const pkgSrc = path.join(resourcesDir, "package.json");
  const lockSrc = path.join(resourcesDir, "package-lock.json");
  if (!fs.existsSync(pkgSrc) || !fs.existsSync(lockSrc)) {
    throw new MwgAdapterError("MWG_NOT_INSTALLED", `Missing pinned manifest in ${resourcesDir}`);
  }
  fs.mkdirSync(home, { recursive: true });
  fs.copyFileSync(pkgSrc, path.join(home, "package.json"));
  fs.copyFileSync(lockSrc, path.join(home, "package-lock.json"));

  log(`Installing ${MWG_PACKAGE}@${MWG_VERSION} into ${home} (npm ci --ignore-scripts)...`);
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const ciRes = await exec(
    npmCmd,
    ["ci", "--prefix", home, "--ignore-scripts", "--no-audit", "--no-fund"],
    {
      cwd: home,
      env: buildChildEnv(env),
      timeout: SETUP_TIMEOUT_MS,
      maxBuffer: MWG_MAX_STDOUT,
    }
  );
  if (ciRes.code !== 0) {
    throw new MwgAdapterError(
      "MWG_EXEC_ERROR",
      `npm ci failed (exit ${ciRes.code}): ${(ciRes.stderr || ciRes.stdout).trim()}`
    );
  }

  verifyInstall(home);

  const lock = JSON.parse(fs.readFileSync(path.join(home, "package-lock.json"), "utf8"));
  const lic = lock?.packages?.[`node_modules/${MWG_PACKAGE}`]?.license;
  if (lic && !ALLOWED_LICENSES.has(lic)) {
    throw new MwgAdapterError("MWG_INTEGRITY_MISMATCH", `Disallowed license: ${lic}`);
  }
  return {
    home,
    version: MWG_VERSION,
    integrity: MWG_INTEGRITY,
    telemetryDisabled: true,
    license: lic || "Apache-2.0",
  };
}

export async function runSearch(query, opts = {}) {
  if (typeof query !== "string" || query.includes("\0") || query.trim().length < 2 || query.length > 120) {
    throw new MwgAdapterError("INVALID_ARGS", "search requires --query (2..120 chars).");
  }
  const cleanQuery = query.trim();
  const res = await runCli(["search", cleanQuery], opts);
  if (res.code !== 0) {
    throw new MwgAdapterError(
      "MWG_EXEC_ERROR",
      `search failed (exit ${res.code}): ${(res.stderr || res.stdout).trim()}`,
      1
    );
  }
  let results;
  try {
    results = JSON.parse(res.stdout);
  } catch {
    throw new MwgAdapterError("MWG_EXEC_ERROR", "Malformed JSON from search.", 1);
  }
  if (!Array.isArray(results)) {
    throw new MwgAdapterError("MWG_EXEC_ERROR", "Expected array from search.", 1);
  }
  return {
    adapterVersion: MWG_VERSION,
    telemetryDisabled: true,
    query: cleanQuery,
    results,
  };
}

export async function runRetrieve(ids, opts = {}) {
  if (typeof ids !== "string" || !IDS_RE.test(ids)) {
    throw new MwgAdapterError(
      "INVALID_ARGS",
      "retrieve requires --ids matching ^[a-z0-9-]+(,[a-z0-9-]+){0,9}$."
    );
  }
  const res = await runCli(["retrieve", ids], opts);
  if (res.code !== 0) {
    throw new MwgAdapterError(
      "MWG_EXEC_ERROR",
      `retrieve failed (exit ${res.code}): ${(res.stderr || res.stdout).trim()}`,
      1
    );
  }
  return {
    adapterVersion: MWG_VERSION,
    telemetryDisabled: true,
    ids: ids.split(","),
    content: res.stdout,
  };
}

export async function runLegacyScan(targetPath, { mode = "warn", cwd = process.cwd(), ...rest } = {}) {
  if (!ALLOWED_SCAN_MODES.has(mode)) {
    throw new MwgAdapterError("INVALID_ARGS", `Invalid --mode "${mode}". Expected warn|strict.`);
  }
  const realTarget = confinePath(targetPath, { cwd });
  const relTarget = path.relative(fs.realpathSync(cwd), realTarget) || ".";
  const res = await runCli(["legacy-scan", realTarget, "--json"], { cwd, ...rest });
  if (res.code !== 0) {
    throw new MwgAdapterError(
      "MWG_EXEC_ERROR",
      `legacy-scan failed (exit ${res.code}): ${(res.stderr || res.stdout).trim()}`,
      1
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new MwgAdapterError("MWG_EXEC_ERROR", "Malformed JSON from legacy-scan.", 1);
  }
  return normalizeLegacyScan(parsed, { target: relTarget, mode });
}

/* ------------------------------------------------------------------ */
/* CLI                                                                */
/* ------------------------------------------------------------------ */

const COMMANDS = new Set(["setup", "search", "retrieve", "legacy-scan"]);
const USAGE = [
  "Usage:",
  "  node mwg-adapter.mjs setup",
  '  node mwg-adapter.mjs search      --query "<2-5 words>" [--json]',
  '  node mwg-adapter.mjs retrieve    --ids "<id1,id2>" [--json]',
  "  node mwg-adapter.mjs legacy-scan --target <rel-path> [--mode warn|strict] [--json]",
].join("\n");

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new MwgAdapterError("INVALID_ARGS", `Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  if (argv.length === 0) throw new MwgAdapterError("INVALID_ARGS", "Missing subcommand.");
  if (argv[0] === "--help" || argv[0] === "-h") return { help: true };
  const command = argv[0];
  if (!COMMANDS.has(command)) {
    throw new MwgAdapterError("INVALID_ARGS", `Unknown subcommand: ${command}`);
  }
  const opts = { command, query: null, ids: null, target: null, mode: "warn", help: false };
  const allowed = {
    setup: [],
    search: ["--query"],
    retrieve: ["--ids"],
    "legacy-scan": ["--target", "--mode"],
  }[command];

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--json") continue;
    if (!allowed.includes(arg)) {
      throw new MwgAdapterError("INVALID_ARGS", `Unknown argument for ${command}: ${arg}`);
    }
    opts[arg.slice(2)] = readRequiredFlagValue(argv, ++i, arg);
  }

  if (opts.help) return opts;
  if (command === "search") {
    if (!opts.query || opts.query.includes("\0") || opts.query.trim().length < 2 || opts.query.length > 120) {
      throw new MwgAdapterError("INVALID_ARGS", "search requires --query (2..120 chars).");
    }
    opts.query = opts.query.trim();
  }
  if (command === "retrieve") {
    if (!opts.ids || !IDS_RE.test(opts.ids)) {
      throw new MwgAdapterError(
        "INVALID_ARGS",
        "retrieve requires --ids matching ^[a-z0-9-]+(,[a-z0-9-]+){0,9}$."
      );
    }
  }
  if (command === "legacy-scan") {
    if (!opts.target) {
      throw new MwgAdapterError("INVALID_ARGS", "legacy-scan requires --target <rel-path>.");
    }
    if (!ALLOWED_SCAN_MODES.has(opts.mode)) {
      throw new MwgAdapterError("INVALID_ARGS", `Invalid --mode "${opts.mode}". Expected warn|strict.`);
    }
  }
  return opts;
}

function emitError(err) {
  const code = err instanceof MwgAdapterError ? err.code : "MWG_EXEC_ERROR";
  process.stderr.write(`${JSON.stringify({ code, message: err.message })}\n`);
  return err instanceof MwgAdapterError ? err.exitCode : 1;
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.exitCode = emitError(err);
    return;
  }
  if (opts.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = 0;
    return;
  }
  try {
    const out = (obj) => process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
    switch (opts.command) {
      case "setup": {
        const res = await runSetup({ log: (m) => process.stderr.write(`${m}\n`), ...deps });
        out({ status: "PASS", ...res });
        process.exitCode = 0;
        break;
      }
      case "search": {
        out(await runSearch(opts.query, deps));
        process.exitCode = 0;
        break;
      }
      case "retrieve": {
        out(await runRetrieve(opts.ids, deps));
        process.exitCode = 0;
        break;
      }
      case "legacy-scan": {
        const report = await runLegacyScan(opts.target, { mode: opts.mode, ...deps });
        out(report);
        process.exitCode = report.status === "FAIL" ? 1 : 0;
        break;
      }
      default:
        throw new MwgAdapterError("INVALID_ARGS", `Unknown subcommand: ${opts.command}`);
    }
  } catch (err) {
    process.exitCode = emitError(err);
  }
}

function safeRealpath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export function isDirectExecution(argv1 = process.argv[1], metaUrl = import.meta.url) {
  if (!argv1) return false;
  return safeRealpath(argv1) === safeRealpath(fileURLToPath(metaUrl));
}

if (isDirectExecution()) {
  await main();
}
