#!/usr/bin/env node
/**
 * DESIGN.md Pinned Upstream Adapter (Zero Dependencies, ADR-0010)
 *
 * Reaches `@google/design.md@0.4.0` through a pinned, integrity-checked,
 * out-of-repo cache. The plugin itself never depends on the package.
 *
 * Usage:
 *   node designmd-adapter.mjs setup
 *   node designmd-adapter.mjs model  --file <DESIGN.md>
 *   node designmd-adapter.mjs lint   --file <DESIGN.md>
 *   node designmd-adapter.mjs diff   --base <old.md> --head <new.md>
 *   node designmd-adapter.mjs export --file <DESIGN.md> --format css-tailwind|dtcg|css-vars
 *   node designmd-adapter.mjs spec   [--rules]
 *
 * Exit codes: 0 PASS / 1 FAIL / 2 CONFIG_ERROR. Errors: stderr JSON {code, message}.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DESIGNMD_VERSION = "0.4.0";
export const DESIGNMD_PACKAGE = "@google/design.md";
export const DESIGNMD_INTEGRITY =
  "sha512-7aNIv6hslxIZ9igXq1abbVu+ue/ft/oFMUrAuhzpVFijGr9v+l0CkkCBQsHozucNiZHIBS43XC6l8gYDZRys9Q==";
export const MAX_FILE_BYTES = 512 * 1024;
export const UPSTREAM_TIMEOUT_MS = 30_000;
export const UPSTREAM_MAX_STDOUT = 4 * 1024 * 1024;
export const SETUP_TIMEOUT_MS = 180_000;
export const EXPORT_FORMATS = new Set(["css-tailwind", "dtcg", "css-vars"]);
/** ADR-0010 addendum: the only audit exception, expiring 2027-01-31 (inclusive, UTC). */
export const AUDIT_ALLOWLIST = Object.freeze([
  { id: "GHSA-mrhx-c7xc-m3w5", expires: "2027-01-31T23:59:59.999Z" },
]);
export const ALLOWED_LICENSES = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
]);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RESOURCES_DIR = path.resolve(__dirname, "../resources/designmd");
const SETUP_HINT = "node skills/cf-design-tokens/scripts/designmd-adapter.mjs setup";

export class AdapterError extends Error {
  constructor(code, message, exitCode = 2) {
    super(message);
    this.name = "AdapterError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

/* ------------------------------------------------------------------ */
/* Cache location, installation & integrity                           */
/* ------------------------------------------------------------------ */

export function resolveHome(env = process.env) {
  if (env.CF_DESIGNMD_HOME) return path.resolve(env.CF_DESIGNMD_HOME);
  const base = env.XDG_CACHE_HOME ? path.resolve(env.XDG_CACHE_HOME) : path.join(os.homedir(), ".cache");
  return path.join(base, "code-factory", "designmd", DESIGNMD_VERSION);
}

function packageDir(home) {
  return path.join(home, "node_modules", "@google", "design.md");
}

export function upstreamPaths(home) {
  const pkg = packageDir(home);
  return {
    pkg,
    linter: path.join(pkg, "dist", "linter", "index.js"),
    bin: path.join(home, "node_modules", ".bin", "design.md"),
    lock: path.join(home, "package-lock.json"),
  };
}

/** Throws DESIGNMD_NOT_INSTALLED / DESIGNMD_INTEGRITY_MISMATCH; returns resolved paths. */
export function verifyInstall(home) {
  const p = upstreamPaths(home);
  if (!fs.existsSync(p.linter) || !fs.existsSync(p.lock)) {
    throw new AdapterError(
      "DESIGNMD_NOT_INSTALLED",
      `@google/design.md@${DESIGNMD_VERSION} is not installed at ${home}. Run (human-approved): ${SETUP_HINT}`
    );
  }
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(p.lock, "utf8"));
  } catch {
    throw new AdapterError("DESIGNMD_INTEGRITY_MISMATCH", `Unreadable lock file: ${p.lock}`);
  }
  const entry = lock?.packages?.["node_modules/@google/design.md"];
  if (!entry || entry.integrity !== DESIGNMD_INTEGRITY || entry.version !== DESIGNMD_VERSION) {
    throw new AdapterError(
      "DESIGNMD_INTEGRITY_MISMATCH",
      `Pinned integrity/version mismatch for ${DESIGNMD_PACKAGE} in ${p.lock}. Delete the cache and re-run: ${SETUP_HINT}`
    );
  }
  let installed;
  try {
    installed = JSON.parse(fs.readFileSync(path.join(p.pkg, "package.json"), "utf8"));
  } catch {
    installed = null;
  }
  if (!installed || installed.version !== DESIGNMD_VERSION) {
    throw new AdapterError(
      "DESIGNMD_INTEGRITY_MISMATCH",
      `Installed ${DESIGNMD_PACKAGE} version does not match ${DESIGNMD_VERSION}. Re-run: ${SETUP_HINT}`
    );
  }
  return p;
}

const defaultImporter = (absPath) => import(pathToFileURL(absPath).href);

/** Loads the upstream linter module. `importer` is injectable (tests mock ONLY this boundary). */
export async function loadUpstream({ home = resolveHome(), importer = defaultImporter } = {}) {
  const p = verifyInstall(home);
  const mod = await importer(p.linter);
  if (!mod || typeof mod.lint !== "function") {
    throw new AdapterError("DESIGNMD_INTEGRITY_MISMATCH", "Upstream module does not export lint().");
  }
  return mod;
}

/* ------------------------------------------------------------------ */
/* Path confinement                                                   */
/* ------------------------------------------------------------------ */

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Resolves `file` (realpath) and confines it to cwd. Throws PATH_OUTSIDE_WORKSPACE / FILE_TOO_LARGE. */
export function confinePath(file, { cwd = process.cwd(), mustExist = true } = {}) {
  if (typeof file !== "string" || file === "" || file.includes("\0")) {
    throw new AdapterError("CONFIG_ERROR", "A non-empty file path is required.");
  }
  const root = fs.realpathSync(cwd);
  const abs = path.resolve(cwd, file);
  let real;
  if (fs.existsSync(abs)) {
    real = fs.realpathSync(abs);
  } else if (mustExist) {
    throw new AdapterError("CONFIG_ERROR", `File not found: ${abs}`);
  } else {
    // QA N1: walk up to the nearest existing ancestor before realpathSync so a symlinked
    // parent + non-existent nested subdirectory cannot escape cwd before mkdirSync({ recursive: true }).
    const parts = [];
    let cur = abs;
    while (true) {
      let existsOnDisk = false;
      try {
        fs.lstatSync(cur);
        existsOnDisk = true;
      } catch {
        existsOnDisk = false;
      }
      if (existsOnDisk) break;
      const next = path.dirname(cur);
      if (next === cur) break;
      parts.unshift(path.basename(cur));
      cur = next;
    }
    let base;
    try {
      base = fs.realpathSync(cur);
    } catch {
      throw new AdapterError("PATH_OUTSIDE_WORKSPACE", `Dangling or unreadable ancestor in path: ${file}`);
    }
    real = path.join(base, ...parts);
  }
  if (!isInside(root, real)) {
    throw new AdapterError("PATH_OUTSIDE_WORKSPACE", `Path resolves outside the workspace: ${file}`);
  }
  return real;
}

export function readDesignFile(file, { cwd = process.cwd() } = {}) {
  const real = confinePath(file, { cwd });
  const st = fs.statSync(real);
  if (!st.isFile()) throw new AdapterError("CONFIG_ERROR", `Not a file: ${file}`);
  if (st.size > MAX_FILE_BYTES) {
    throw new AdapterError("FILE_TOO_LARGE", `${file} is ${st.size} bytes (max ${MAX_FILE_BYTES}).`);
  }
  return { path: real, content: fs.readFileSync(real, "utf8") };
}

/* ------------------------------------------------------------------ */
/* Model normalization                                                */
/* ------------------------------------------------------------------ */

function isAllowlistedFinding(f) {
  const p = typeof f?.path === "string" ? f.path : "";
  if ((f.rule === "unknown-key" || f.rule === "token-like-ignored") && /^x-cf-/.test(p)) return true;
  if (f.rule === "broken-ref" && /^components\.[^.]+\.onSurface$/.test(p)) return true;
  return false;
}

function round(n, dp) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

function colorJSON(c) {
  return {
    hex: String(c.hex).toLowerCase(),
    r: c.r,
    g: c.g,
    b: c.b,
    a: typeof c.a === "number" ? c.a : 1,
  };
}

function dimString(d) {
  return `${d.value}${d.unit}`;
}

function typographyJSON(t) {
  const out = {};
  if (t.fontFamily !== undefined) out.fontFamily = t.fontFamily;
  if (t.fontSize && typeof t.fontSize === "object") {
    out.fontSize = dimString(t.fontSize);
    if (t.fontSize.unit === "px") out.fontSizePx = t.fontSize.value;
    else if (t.fontSize.unit === "rem" || t.fontSize.unit === "em") out.fontSizePx = round(t.fontSize.value * 16, 4);
  }
  if (typeof t.fontWeight === "number") out.fontWeight = t.fontWeight;
  if (t.lineHeight !== undefined) {
    out.lineHeight = typeof t.lineHeight === "object" ? dimString(t.lineHeight) : t.lineHeight;
  }
  if (t.letterSpacing !== undefined) {
    out.letterSpacing = typeof t.letterSpacing === "object" ? dimString(t.letterSpacing) : String(t.letterSpacing);
  }
  return out;
}

function sortedObject(entries) {
  const out = {};
  for (const [k, v] of [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) out[k] = v;
  return out;
}

function toPlain(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

/**
 * Converts an upstream LintReport into ModelJSON (spec §3.1). Component values that
 * are identity-equal to a symbol-table entry are emitted as `{section.token}` refs.
 */
export function toModelJSON(lintReport) {
  if (!lintReport || typeof lintReport !== "object" || !lintReport.designSystem) {
    throw new AdapterError("UPSTREAM_PARSE_ERROR", "Upstream lint report is missing designSystem.", 1);
  }
  const ds = lintReport.designSystem;
  const asEntries = (m) => (m instanceof Map ? [...m.entries()] : Object.entries(m ?? {}));

  const refBySymbol = new Map();
  for (const [key, val] of asEntries(ds.symbolTable)) {
    if (val && typeof val === "object") {
      const list = refBySymbol.get(val) ?? [];
      list.push(key);
      refBySymbol.set(val, list);
    }
  }

  const colors = sortedObject(asEntries(ds.colors).map(([k, v]) => [k, colorJSON(v)]));
  const typography = sortedObject(asEntries(ds.typography).map(([k, v]) => [k, typographyJSON(v)]));
  const rounded = sortedObject(asEntries(ds.rounded).map(([k, v]) => [k, typeof v === "object" ? dimString(v) : v]));
  const spacing = sortedObject(asEntries(ds.spacing).map(([k, v]) => [k, typeof v === "object" ? dimString(v) : v]));

  const components = sortedObject(
    asEntries(ds.components).map(([name, def]) => {
      const props = [];
      for (const [prop, val] of asEntries(def?.properties)) {
        const refs = val && typeof val === "object" ? refBySymbol.get(val) : undefined;
        if (refs && refs.length > 0) {
          props.push([prop, `{${[...refs].sort()[0]}}`]);
        } else if (val && typeof val === "object" && val.type === "color") {
          props.push([prop, colorJSON(val)]);
        } else if (val && typeof val === "object" && val.type === "dimension") {
          props.push([prop, dimString(val)]);
        } else if (val && typeof val === "object" && val.type === "typography") {
          continue; // inline typography objects are not representable; refs are.
        } else if (typeof val === "string" || typeof val === "number") {
          props.push([prop, val]);
        } else if (typeof val === "boolean") {
          props.push([prop, String(val)]);
        }
      }
      return [name, sortedObject(props)];
    })
  );

  const extensions = sortedObject(
    Object.entries(ds.unknownKeyValues ?? {})
      .filter(([k]) => k.startsWith("x-cf-"))
      .map(([k, v]) => [k, toPlain(v)])
  );

  const rawFindings = Array.isArray(lintReport.findings) ? lintReport.findings : [];
  const findings = [];
  const suppressedFindings = [];
  for (const f of rawFindings) {
    const clean = { severity: f.severity, message: String(f.message ?? "") };
    if (f.path !== undefined) clean.path = f.path;
    if (f.rule !== undefined) clean.rule = f.rule;
    (isAllowlistedFinding(f) ? suppressedFindings : findings).push(clean);
  }
  const summary = { errors: 0, warnings: 0, infos: 0 };
  for (const f of findings) {
    if (f.severity === "error") summary.errors += 1;
    else if (f.severity === "warning") summary.warnings += 1;
    else summary.infos += 1;
  }

  const sections = (Array.isArray(lintReport.documentSections) ? lintReport.documentSections : []).map((s) => ({
    heading: String(s.heading ?? ""),
    content: String(s.content ?? ""),
  }));

  return {
    name: typeof ds.name === "string" ? ds.name : null,
    colors,
    typography,
    rounded,
    spacing,
    components,
    extensions,
    sections,
    findings,
    summary,
    suppressedFindings,
  };
}

/** Runs upstream lint in-process and returns ModelJSON. */
export async function buildModel(file, { cwd = process.cwd(), home, importer } = {}) {
  const { path: real, content } = readDesignFile(file, { cwd });
  const mod = await loadUpstream({ home, importer });
  let report;
  try {
    report = mod.lint(content, { filePath: real });
  } catch (err) {
    throw new AdapterError("UPSTREAM_PARSE_ERROR", `Upstream failed to parse ${file}: ${err.message}`, 1);
  }
  const model = toModelJSON(report);
  return { model, content, path: real };
}

/* ------------------------------------------------------------------ */
/* Diff verdict                                                       */
/* ------------------------------------------------------------------ */

const DIFF_SECTIONS = ["colors", "typography", "rounded", "spacing", "components"];

export function normalizeDiff(upstreamDiff) {
  if (!upstreamDiff || typeof upstreamDiff !== "object" || typeof upstreamDiff.tokens !== "object") {
    throw new AdapterError("UPSTREAM_PARSE_ERROR", "Upstream diff output is missing `tokens`.", 1);
  }
  const removedTokens = [];
  const modifiedTokens = [];
  for (const section of DIFF_SECTIONS) {
    const s = upstreamDiff.tokens?.[section] ?? {};
    for (const n of Array.isArray(s.removed) ? s.removed : []) removedTokens.push(`${section}.${n}`);
    for (const n of Array.isArray(s.modified) ? s.modified : []) modifiedTokens.push(`${section}.${n}`);
  }
  removedTokens.sort();
  modifiedTokens.sort();
  const regression = upstreamDiff.regression === true;
  const deltaRaw = Number(upstreamDiff.findings?.delta?.errors ?? 0);
  const deltaErrors = Number.isFinite(deltaRaw) ? deltaRaw : 0;
  const reasons = [];
  if (regression) reasons.push("design.md diff reports regression=true (findings got worse).");
  if (deltaErrors > 0) reasons.push(`design.md diff: lint errors increased by ${deltaErrors}.`);
  return {
    verdict: reasons.length > 0 ? "BLOCK" : "SHIP",
    regression,
    deltaErrors,
    removedTokens,
    modifiedTokens,
    reasons,
  };
}

/* ------------------------------------------------------------------ */
/* Upstream CLI spawn (execFile, no shell)                            */
/* ------------------------------------------------------------------ */

function defaultExec(file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

export async function runUpstreamCli(args, { home = resolveHome(), exec = defaultExec, allowNonZero = false } = {}) {
  const p = verifyInstall(home);
  const res = await exec(process.execPath, [p.bin, ...args], {
    timeout: UPSTREAM_TIMEOUT_MS,
    maxBuffer: UPSTREAM_MAX_STDOUT,
    shell: false,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: "1" },
  });
  const err = res.error;
  if (err) {
    if (err.killed || err.signal === "SIGTERM" || err.code === "ETIMEDOUT") {
      throw new AdapterError("DESIGNMD_TIMEOUT", `Upstream CLI exceeded ${UPSTREAM_TIMEOUT_MS} ms.`);
    }
    if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      throw new AdapterError("UPSTREAM_PARSE_ERROR", "Upstream CLI output exceeded the 4 MB cap.", 1);
    }
    if (!(allowNonZero && typeof err.code === "number")) {
      throw new AdapterError(
        "UPSTREAM_PARSE_ERROR",
        `Upstream CLI failed (${err.code ?? "error"}): ${(res.stderr || err.message).trim().slice(0, 500)}`,
        1
      );
    }
  }
  return res.stdout;
}

export function parseJsonOutput(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    const start = stdout.indexOf("{");
    const end = stdout.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(stdout.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }
    throw new AdapterError("UPSTREAM_PARSE_ERROR", "Upstream CLI did not emit valid JSON.", 1);
  }
}

export async function runDiff(base, head, { cwd = process.cwd(), home, exec } = {}) {
  const b = readDesignFile(base, { cwd });
  const h = readDesignFile(head, { cwd });
  const stdout = await runUpstreamCli(["diff", b.path, h.path, "--format", "json"], {
    home,
    exec,
    allowNonZero: true, // upstream exits 1 on regression but still prints JSON
  });
  return normalizeDiff(parseJsonOutput(stdout));
}

export async function runExport(file, format, { cwd = process.cwd(), home, exec } = {}) {
  if (!EXPORT_FORMATS.has(format)) {
    throw new AdapterError("CONFIG_ERROR", `Invalid --format "${format}". Expected css-tailwind|dtcg|css-vars.`);
  }
  const f = readDesignFile(file, { cwd });
  return runUpstreamCli(["export", f.path, "--format", format], { home, exec });
}

export async function runSpec({ rules = false, home, exec } = {}) {
  const args = rules ? ["spec", "--rulesOnly", "--format", "json"] : ["spec", "--format", "json"];
  return parseJsonOutput(await runUpstreamCli(args, { home, exec }));
}

/* ------------------------------------------------------------------ */
/* Setup (human-approved; network via npm ci)                         */
/* ------------------------------------------------------------------ */

function advisoryId(via) {
  const url = typeof via?.url === "string" ? via.url : "";
  const m = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(url) ?? /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(String(via?.title ?? ""));
  return m ? m[0] : `advisory-${via?.source ?? "unknown"}`;
}

/** Evaluates `npm audit --json` (v2). High/Critical blocks unless allowlisted and unexpired at `now`. */
export function evaluateAudit(audit, { now = new Date() } = {}) {
  try {
    assertAuditReport(audit);
  } catch (err) {
    return {
      pass: false,
      blocking: [{ id: "audit-error", severity: "high", package: null, title: err.message }],
      allowlisted: [],
    };
  }
  const blocking = new Map();
  const allowlisted = new Map();
  const vulns = audit.vulnerabilities;
  let advisoryObjects = 0;
  for (const v of Object.values(vulns)) {
    for (const via of Array.isArray(v?.via) ? v.via : []) {
      if (!via || typeof via !== "object") continue;
      advisoryObjects += 1;
      const sev = String(via.severity ?? v.severity ?? "").toLowerCase();
      if (sev !== "high" && sev !== "critical") continue;
      const id = advisoryId(via);
      const rule = AUDIT_ALLOWLIST.find((a) => a.id.toLowerCase() === id.toLowerCase());
      const record = { id, severity: sev, package: via.name ?? null, title: via.title ?? null };
      if (rule && now.getTime() <= Date.parse(rule.expires)) allowlisted.set(id, record);
      else blocking.set(id, { ...record, expired: Boolean(rule) });
    }
  }
  const meta = audit?.metadata?.vulnerabilities ?? {};
  const highCrit = Number(meta.high ?? 0) + Number(meta.critical ?? 0);
  if (highCrit > 0 && advisoryObjects === 0) {
    blocking.set("unattributed", { id: "unattributed", severity: "high", package: null, title: "High/Critical count without advisory detail" });
  }
  return { pass: blocking.size === 0, blocking: [...blocking.values()], allowlisted: [...allowlisted.values()] };
}

/**
 * License sweep over the committed lock. When the lock entry has no `license` field, the installed
 * package.json is consulted (`license`, or legacy `licenses[].type`). `@google/design.md` (no license
 * field) must ship an Apache-2.0 LICENSE file.
 */
export function evaluateLicenses(lock, { readLicenseFile = () => "", readPackageJson = () => null } = {}) {
  const violations = [];
  for (const [key, entry] of Object.entries(lock?.packages ?? {})) {
    if (key === "") continue;
    if (key === "node_modules/@google/design.md" && !entry?.license) {
      if (!/Apache License/i.test(readLicenseFile(key))) violations.push({ package: key, license: null });
      continue;
    }
    let licenses = entry?.license ? [entry.license] : [];
    if (licenses.length === 0) {
      const pkg = readPackageJson(key);
      if (typeof pkg?.license === "string") licenses = [pkg.license];
      else if (Array.isArray(pkg?.licenses)) licenses = pkg.licenses.map((l) => (typeof l === "string" ? l : l?.type));
    }
    if (licenses.length === 0 || !licenses.every((l) => ALLOWED_LICENSES.has(String(l)))) {
      violations.push({ package: key, license: licenses.length ? licenses.join(" AND ") : null });
    }
  }
  return { pass: violations.length === 0, violations };
}

/**
 * Fail-closed shape check for `npm audit --json` (QA B2). npm exits 1 and still prints JSON such as
 * `{ "message": ..., "error": {...} }` when offline or when the registry fails. Treat anything that is not a
 * v2 report (top-level `error`, or missing `vulnerabilities` / `metadata.vulnerabilities` objects)
 * as an audit failure, never as "0 vulnerabilities".
 */
export function assertAuditReport(audit) {
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!isObj(audit)) {
    throw new AdapterError("DESIGNMD_INTEGRITY_MISMATCH", "npm audit returned a non-object report; failing closed.");
  }
  if (audit.error !== undefined) {
    const detail = String(audit.message ?? audit.error?.summary ?? "unknown error").slice(0, 300);
    throw new AdapterError("DESIGNMD_INTEGRITY_MISMATCH", `npm audit failed (${detail}); failing closed.`);
  }
  if (!isObj(audit.vulnerabilities) || !isObj(audit.metadata) || !isObj(audit.metadata.vulnerabilities)) {
    throw new AdapterError(
      "DESIGNMD_INTEGRITY_MISMATCH",
      "npm audit report is missing vulnerabilities/metadata.vulnerabilities; failing closed."
    );
  }
}

export async function runSetup({ home = resolveHome(), exec = defaultExec, now = () => new Date(), log = () => {} } = {}) {
  fs.mkdirSync(home, { recursive: true });
  for (const f of ["package.json", "package-lock.json"]) {
    fs.copyFileSync(path.join(RESOURCES_DIR, f), path.join(home, f));
  }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  log(`npm ci --prefix ${home} --ignore-scripts --no-audit --no-fund`);
  const ci = await exec(npm, ["ci", "--prefix", home, "--ignore-scripts", "--no-audit", "--no-fund"], {
    timeout: SETUP_TIMEOUT_MS,
    maxBuffer: UPSTREAM_MAX_STDOUT,
    shell: false,
    cwd: home,
  });
  if (ci.error) {
    if (ci.error.killed) throw new AdapterError("DESIGNMD_TIMEOUT", "npm ci timed out.");
    throw new AdapterError("DESIGNMD_NOT_INSTALLED", `npm ci failed: ${(ci.stderr || ci.error.message).trim().slice(0, 500)}`);
  }
  verifyInstall(home);
  const lock = JSON.parse(fs.readFileSync(path.join(home, "package-lock.json"), "utf8"));
  const licenses = evaluateLicenses(lock, {
    readLicenseFile: (key) => {
      try {
        return fs.readFileSync(path.join(home, key, "LICENSE"), "utf8");
      } catch {
        return "";
      }
    },
    readPackageJson: (key) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(home, key, "package.json"), "utf8"));
      } catch {
        return null;
      }
    },
  });
  if (!licenses.pass) {
    throw new AdapterError("DESIGNMD_INTEGRITY_MISMATCH", `License sweep failed: ${JSON.stringify(licenses.violations)}`);
  }
  const auditRes = await exec(npm, ["audit", "--json", "--prefix", home], {
    timeout: SETUP_TIMEOUT_MS,
    maxBuffer: UPSTREAM_MAX_STDOUT,
    shell: false,
    cwd: home,
  });
  if (auditRes.error?.killed) throw new AdapterError("DESIGNMD_TIMEOUT", "npm audit timed out.");
  let auditJson;
  try {
    auditJson = JSON.parse(auditRes.stdout);
  } catch {
    throw new AdapterError("DESIGNMD_INTEGRITY_MISMATCH", "npm audit did not return JSON; failing closed.");
  }
  assertAuditReport(auditJson);
  const audit = evaluateAudit(auditJson, { now: now() });
  if (!audit.pass) {
    throw new AdapterError(
      "DESIGNMD_INTEGRITY_MISMATCH",
      `npm audit found blocking High/Critical advisories: ${audit.blocking.map((b) => b.id).join(", ")}`
    );
  }
  return { home, version: DESIGNMD_VERSION, integrity: DESIGNMD_INTEGRITY, audit, licenses };
}

/* ------------------------------------------------------------------ */
/* CLI                                                                */
/* ------------------------------------------------------------------ */

const COMMANDS = new Set(["setup", "model", "lint", "diff", "export", "spec"]);
const USAGE = [
  "Usage:",
  "  node designmd-adapter.mjs setup",
  "  node designmd-adapter.mjs model  --file <DESIGN.md>",
  "  node designmd-adapter.mjs lint   --file <DESIGN.md>",
  "  node designmd-adapter.mjs diff   --base <old.md> --head <new.md>",
  "  node designmd-adapter.mjs export --file <DESIGN.md> --format css-tailwind|dtcg|css-vars",
  "  node designmd-adapter.mjs spec   [--rules]",
].join("\n");

function readRequiredFlagValue(argv, index, flag) {
  const val = argv[index];
  if (val === undefined || val === "" || val.startsWith("-")) {
    throw new AdapterError("CONFIG_ERROR", `Missing value for ${flag}.`);
  }
  return val;
}

export function parseArgs(argv) {
  if (argv.length === 0) throw new AdapterError("CONFIG_ERROR", "Missing subcommand.");
  if (argv[0] === "--help" || argv[0] === "-h") return { help: true };
  const command = argv[0];
  if (!COMMANDS.has(command)) throw new AdapterError("CONFIG_ERROR", `Unknown subcommand: ${command}`);
  const opts = { command, file: null, base: null, head: null, format: null, rules: false, help: false };
  const allowed = {
    setup: [],
    model: ["--file"],
    lint: ["--file"],
    diff: ["--base", "--head"],
    export: ["--file", "--format"],
    spec: ["--rules"],
  }[command];
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    // QA B1/N6: every subcommand already emits JSON, so `--json` is accepted as a no-op for uniformity with the other cf-design-tokens scripts.
    if (arg === "--json") continue;
    if (!allowed.includes(arg)) throw new AdapterError("CONFIG_ERROR", `Unknown argument for ${command}: ${arg}`);
    if (arg === "--rules") opts.rules = true;
    else opts[arg.slice(2)] = readRequiredFlagValue(argv, ++i, arg);
  }
  if (opts.help) return opts;
  if ((command === "model" || command === "lint" || command === "export") && !opts.file) {
    throw new AdapterError("CONFIG_ERROR", `${command} requires --file <DESIGN.md>.`);
  }
  if (command === "diff" && (!opts.base || !opts.head)) {
    throw new AdapterError("CONFIG_ERROR", "diff requires --base <old.md> and --head <new.md>.");
  }
  if (command === "export") {
    if (!opts.format) throw new AdapterError("CONFIG_ERROR", "export requires --format css-tailwind|dtcg|css-vars.");
    if (!EXPORT_FORMATS.has(opts.format)) {
      throw new AdapterError("CONFIG_ERROR", `Invalid --format "${opts.format}". Expected css-tailwind|dtcg|css-vars.`);
    }
  }
  return opts;
}

function emitError(err) {
  const code = err instanceof AdapterError ? err.code : "UPSTREAM_PARSE_ERROR";
  process.stderr.write(`${JSON.stringify({ code, message: err.message })}\n`);
  return err instanceof AdapterError ? err.exitCode : 1;
}

export async function main(argv = process.argv.slice(2)) {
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
        const res = await runSetup({ log: (m) => process.stderr.write(`${m}\n`) });
        out({ status: "PASS", ...res });
        process.exitCode = 0;
        break;
      }
      case "model": {
        const { model } = await buildModel(opts.file);
        out(model);
        process.exitCode = 0;
        break;
      }
      case "lint": {
        const { model } = await buildModel(opts.file);
        out({ findings: model.findings, summary: model.summary, suppressedFindings: model.suppressedFindings });
        process.exitCode = model.summary.errors > 0 ? 1 : 0;
        break;
      }
      case "diff": {
        const verdict = await runDiff(opts.base, opts.head);
        out(verdict);
        process.exitCode = verdict.verdict === "BLOCK" ? 1 : 0;
        break;
      }
      case "export": {
        process.stdout.write(await runExport(opts.file, opts.format));
        process.exitCode = 0;
        break;
      }
      case "spec": {
        out(await runSpec({ rules: opts.rules }));
        process.exitCode = 0;
        break;
      }
      default:
        throw new AdapterError("CONFIG_ERROR", `Unknown subcommand: ${opts.command}`);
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
