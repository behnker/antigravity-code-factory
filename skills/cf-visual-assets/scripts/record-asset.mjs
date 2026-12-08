#!/usr/bin/env node
/**
 * Visual asset ledger CLI & library (ingest, approve, remove) for
 * design/assets/assets.manifest.json. Zero external dependencies (Node >= 18).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CAPABILITIES_PATH,
  EXIT_CONFIG,
  EXIT_FAIL,
  EXIT_PASS,
  MAX_IMAGE_BYTES,
  MAX_JSON_BYTES,
  canonicalJson,
  confinePath,
  isDirectExecution,
  isPlainObject,
  isValidRelPath,
  loadCapabilities,
  readJsonBounded,
  sha256Hex,
  validateBrief,
} from "./brief-schema.mjs";
import { readImageInfo } from "./image-headers.mjs";

export const DEFAULT_MANIFEST_PATH = "design/assets/assets.manifest.json";
export const MAX_MANIFEST_ASSETS = 2000;

const ID_RE = /^[a-z0-9-]{3,64}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const PLACEMENTS = new Set(["hero", "inline", "og", "marketing", "decorative"]);
const ALLOWED_TAGS = new Set(["real-person", "logo-trademark", "grounded-claim", "localized-copy", "hero"]);

const BOOLEAN_FLAGS = new Set(["json"]);
const SUBCOMMAND_FLAGS = {
  ingest: new Set([
    "file",
    "origin",
    "brief",
    "cli-json",
    "derived-from",
    "prompt-file",
    "author",
    "license",
    "source-url",
    "alt",
    "placement",
    "id",
    "tags",
    "now",
    "manifest",
    "root",
    "capabilities",
    "json",
  ]),
  approve: new Set(["id", "by", "note", "now", "manifest", "root", "capabilities", "json"]),
  remove: new Set(["id", "manifest", "root", "json"]),
};

class CommandError extends Error {
  constructor(code, message, exitCode = EXIT_CONFIG) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

function toPosixRel(realRoot, absPath) {
  const rel = path.relative(realRoot, absPath).split(path.sep).join("/");
  if (!isValidRelPath(rel)) {
    throw new CommandError("PATH_OUTSIDE_ROOT", `Invalid relative path "${rel}".`, EXIT_CONFIG);
  }
  return rel;
}

function parseTimestamp(nowArg) {
  if (nowArg === undefined) {
    return new Date().toISOString();
  }
  if (typeof nowArg !== "string" || nowArg.trim().length === 0 || Number.isNaN(Date.parse(nowArg))) {
    throw new CommandError("INVALID_TIMESTAMP", `Invalid ISO-8601 timestamp: ${String(nowArg)}`, EXIT_CONFIG);
  }
  return new Date(nowArg).toISOString();
}

function resolveCapabilities(rootDir, capArg) {
  if (capArg === undefined) {
    return loadCapabilities(DEFAULT_CAPABILITIES_PATH);
  }
  const confined = confinePath(rootDir, capArg, { mustExist: true });
  return loadCapabilities(confined);
}

function readImageBounded(filePath, maxImageBytes = MAX_IMAGE_BYTES) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new CommandError("INVALID_FILE", `Target is not a regular file: ${filePath}`, EXIT_CONFIG);
  }
  if (stat.size > maxImageBytes) {
    throw new CommandError("FILE_TOO_LARGE", `Image exceeds ${maxImageBytes} bytes: ${filePath}`, EXIT_CONFIG);
  }
  return fs.readFileSync(filePath);
}

function loadManifest(manifestAbs, { createIfMissing }) {
  if (!fs.existsSync(manifestAbs)) {
    if (createIfMissing) {
      return { version: 1, assets: [] };
    }
    throw new CommandError("MANIFEST_NOT_FOUND", `Manifest does not exist: ${manifestAbs}`, EXIT_CONFIG);
  }
  const doc = readJsonBounded(manifestAbs);
  if (!isPlainObject(doc) || doc.version !== 1 || !Array.isArray(doc.assets)) {
    throw new CommandError("INVALID_MANIFEST", `Malformed manifest file: ${manifestAbs}`, EXIT_CONFIG);
  }
  return doc;
}

function writeManifestAtomic(manifestAbs, manifest) {
  const sorted = {
    version: 1,
    assets: [...manifest.assets].sort((a, b) => String(a.id).localeCompare(String(b.id))),
  };
  const payload = canonicalJson(sorted);
  const dir = path.dirname(manifestAbs);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(manifestAbs)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmpPath, payload, "utf8");
    fs.renameSync(tmpPath, manifestAbs);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function parseCliArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new CommandError("MISSING_SUBCOMMAND", "Expected subcommand: ingest, approve, or remove.", EXIT_CONFIG);
  }
  const subcommand = argv[0];
  const allowed = SUBCOMMAND_FLAGS[subcommand];
  if (!allowed) {
    throw new CommandError("UNKNOWN_SUBCOMMAND", `Unknown subcommand "${subcommand}".`, EXIT_CONFIG);
  }

  const opts = {};
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new CommandError("UNKNOWN_ARGUMENT", `Unexpected positional argument "${token}".`, EXIT_CONFIG);
    }
    const key = token.slice(2);
    if (!allowed.has(key)) {
      throw new CommandError("UNKNOWN_FLAG", `Unknown flag "--${key}" for "${subcommand}".`, EXIT_CONFIG);
    }
    if (BOOLEAN_FLAGS.has(key)) {
      opts[key] = true;
    } else {
      if (i + 1 >= argv.length) {
        throw new CommandError("MISSING_FLAG_VALUE", `Flag "--${key}" requires a value.`, EXIT_CONFIG);
      }
      i += 1;
      opts[key] = argv[i];
    }
  }
  return { subcommand, opts };
}

function parseTagsCsv(tagsArg) {
  if (tagsArg === undefined || tagsArg.trim() === "") {
    return [];
  }
  const seen = new Set();
  for (const raw of tagsArg.split(",")) {
    const tag = raw.trim();
    if (!tag) continue;
    if (!ALLOWED_TAGS.has(tag)) {
      throw new CommandError("INVALID_TAG", `Unknown tag "${tag}".`, EXIT_CONFIG);
    }
    seen.add(tag);
  }
  return [...seen].sort();
}

function deriveSlugId(fileAbs) {
  return path
    .basename(fileAbs, path.extname(fileAbs))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function validateNonAiAlt(placement, alt) {
  if (typeof alt !== "string") {
    throw new CommandError("MISSING_ALT", "--alt is required.", EXIT_CONFIG);
  }
  if (placement === "decorative") {
    if (alt.length > 0) {
      throw new CommandError("DECORATIVE_ALT_NOT_EMPTY", 'Decorative assets must set --alt "".', EXIT_FAIL);
    }
    return alt;
  }
  if (alt.trim().length === 0) {
    throw new CommandError("MISSING_ALT", "Non-decorative assets require non-empty --alt text.", EXIT_FAIL);
  }
  if (alt.length > 250) {
    throw new CommandError("INVALID_ALT", "--alt must be at most 250 characters.", EXIT_FAIL);
  }
  return alt;
}

function validateHttpsUrl(urlStr) {
  if (typeof urlStr !== "string" || urlStr.trim().length === 0) {
    throw new CommandError("MISSING_SOURCE_URL", "--source-url is required for stock assets.", EXIT_CONFIG);
  }
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new CommandError("INVALID_SOURCE_URL", `Invalid URL for --source-url: ${urlStr}`, EXIT_CONFIG);
  }
  if (parsed.protocol !== "https:") {
    throw new CommandError("INVALID_SOURCE_URL", `--source-url must use https://: ${urlStr}`, EXIT_CONFIG);
  }
  return urlStr;
}

function handleIngest(opts, { maxImageBytes, maxAssets }) {
  const rootDir = opts.root ?? process.cwd();
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const manifestRelOrAbs = opts.manifest ?? DEFAULT_MANIFEST_PATH;
  const manifestAbs = confinePath(realRoot, manifestRelOrAbs, { mustExist: false });

  if (!opts.file) {
    throw new CommandError("MISSING_FLAG", "--file is required for ingest.", EXIT_CONFIG);
  }
  if (!opts.origin || !["ai", "human", "stock"].includes(opts.origin)) {
    throw new CommandError("INVALID_ORIGIN", "--origin must be one of ai, human, or stock.", EXIT_CONFIG);
  }

  const fileAbs = confinePath(realRoot, opts.file, { mustExist: true });
  const imgBuf = readImageBounded(fileAbs, maxImageBytes);
  let info;
  try {
    info = readImageInfo(imgBuf);
  } catch (err) {
    throw new CommandError(err.code || "UNSUPPORTED_IMAGE_FORMAT", err.message, EXIT_FAIL);
  }

  const sha256 = sha256Hex(imgBuf);
  const bytes = imgBuf.length;
  const relPath = toPosixRel(realRoot, fileAbs);
  const nowIso = parseTimestamp(opts.now);

  let entry;

  if (opts.origin === "ai") {
    if (!opts.brief || !opts["cli-json"]) {
      throw new CommandError("MISSING_FLAG", "AI ingest requires --brief and --cli-json.", EXIT_CONFIG);
    }
    const caps = resolveCapabilities(realRoot, opts.capabilities);
    const briefAbs = confinePath(realRoot, opts.brief, { mustExist: true });
    const briefRaw = fs.readFileSync(briefAbs);
    if (briefRaw.length > MAX_JSON_BYTES) {
      throw new CommandError("FILE_TOO_LARGE", `Brief JSON exceeds ${MAX_JSON_BYTES} bytes.`, EXIT_CONFIG);
    }
    const brief = readJsonBounded(briefAbs);
    const briefCheck = validateBrief(brief, caps);
    if (!briefCheck.ok) {
      throw new CommandError(briefCheck.errors[0].code, `Brief validation failed: ${briefCheck.errors[0].message}`, EXIT_FAIL);
    }

    const cliJsonAbs = confinePath(realRoot, opts["cli-json"], { mustExist: true });
    const cliJson = readJsonBounded(cliJsonAbs);
    if (
      !isPlainObject(cliJson) ||
      typeof cliJson.path !== "string" ||
      cliJson.path.trim().length === 0 ||
      typeof cliJson.mime_type !== "string" ||
      cliJson.mime_type.trim().length === 0 ||
      typeof cliJson.response_id !== "string" ||
      cliJson.response_id.trim().length === 0
    ) {
      throw new CommandError("INVALID_CLI_JSON", "--cli-json must include non-empty path, mime_type, and response_id.", EXIT_FAIL);
    }

    const cliFileAbs = confinePath(realRoot, cliJson.path, { mustExist: true });
    if (cliFileAbs !== fileAbs) {
      throw new CommandError(
        "CLI_JSON_PATH_MISMATCH",
        `--cli-json path (${cliJson.path}) does not match --file (${opts.file}).`,
        EXIT_FAIL
      );
    }

    const id = opts.id ?? brief.id;
    if (!ID_RE.test(id)) {
      throw new CommandError("INVALID_ID", `Asset id "${id}" must match /^[a-z0-9-]{3,64}$/.`, EXIT_CONFIG);
    }

    let promptSha256;
    if (opts["prompt-file"] !== undefined) {
      const promptAbs = confinePath(realRoot, opts["prompt-file"], { mustExist: true });
      const promptStat = fs.statSync(promptAbs);
      if (promptStat.size > MAX_JSON_BYTES) {
        throw new CommandError("FILE_TOO_LARGE", `Prompt file exceeds ${MAX_JSON_BYTES} bytes.`, EXIT_CONFIG);
      }
      promptSha256 = sha256Hex(fs.readFileSync(promptAbs));
    } else if (typeof cliJson.prompt_sha256 === "string" && SHA256_RE.test(cliJson.prompt_sha256)) {
      promptSha256 = cliJson.prompt_sha256;
    }

    entry = {
      id,
      path: relPath,
      origin: "ai",
      sha256,
      bytes,
      mime: info.mime,
      width: info.width,
      height: info.height,
      placement: brief.usage.placement,
      alt: brief.usage.alt,
      tags: [...brief.tags].sort(),
      c2pa: {
        present: info.c2pa.present,
        container: info.c2pa.container,
        atIngest: info.c2pa.present,
      },
      model: brief.output.model,
      responseId: cliJson.response_id,
      briefPath: toPosixRel(realRoot, briefAbs),
      briefSha256: sha256Hex(briefRaw),
      generatedAt: nowIso,
    };

    if (promptSha256 !== undefined) {
      entry.promptSha256 = promptSha256;
    }
    if (opts["derived-from"] !== undefined) {
      if (!ID_RE.test(opts["derived-from"])) {
        throw new CommandError("INVALID_ID", `derived-from id "${opts["derived-from"]}" is invalid.`, EXIT_CONFIG);
      }
      entry.derivedFrom = opts["derived-from"];
    }
  } else {
    if (!opts.placement || !PLACEMENTS.has(opts.placement)) {
      throw new CommandError("INVALID_PLACEMENT", "--placement must be hero, inline, og, marketing, or decorative.", EXIT_CONFIG);
    }
    const alt = validateNonAiAlt(opts.placement, opts.alt);
    const id = opts.id ?? deriveSlugId(fileAbs);
    if (!ID_RE.test(id)) {
      throw new CommandError("INVALID_ID", `Asset id "${id}" must match /^[a-z0-9-]{3,64}$/.`, EXIT_CONFIG);
    }
    const tags = parseTagsCsv(opts.tags);

    entry = {
      id,
      path: relPath,
      origin: opts.origin,
      sha256,
      bytes,
      mime: info.mime,
      width: info.width,
      height: info.height,
      placement: opts.placement,
      alt,
      tags,
      c2pa: {
        present: info.c2pa.present,
        container: info.c2pa.container,
        atIngest: info.c2pa.present,
      },
    };

    if (opts.origin === "human") {
      if (typeof opts.author !== "string" || opts.author.trim().length === 0) {
        throw new CommandError("MISSING_AUTHOR", "--author is required for human assets.", EXIT_CONFIG);
      }
      entry.author = opts.author.trim();
    } else {
      if (typeof opts.license !== "string" || opts.license.trim().length === 0) {
        throw new CommandError("MISSING_LICENSE", "--license is required for stock assets.", EXIT_CONFIG);
      }
      entry.license = opts.license.trim();
      entry.sourceUrl = validateHttpsUrl(opts["source-url"]);
    }
  }

  const manifest = loadManifest(manifestAbs, { createIfMissing: true });
  const existingIdx = manifest.assets.findIndex((a) => a.id === entry.id);
  let approvalCleared = false;

  if (existingIdx >= 0) {
    const existing = manifest.assets[existingIdx];
    if (existing.approval) {
      if (existing.sha256 === entry.sha256) {
        entry.approval = existing.approval;
      } else {
        approvalCleared = true;
      }
    }
    manifest.assets[existingIdx] = entry;
  } else {
    if (manifest.assets.length >= maxAssets) {
      throw new CommandError("MANIFEST_LIMIT_EXCEEDED", `Manifest cannot exceed ${maxAssets} assets.`, EXIT_CONFIG);
    }
    manifest.assets.push(entry);
  }

  writeManifestAtomic(manifestAbs, manifest);

  return {
    exitCode: EXIT_PASS,
    output: {
      ok: true,
      action: "ingest",
      id: entry.id,
      manifest: toPosixRel(realRoot, manifestAbs),
      approvalCleared,
      entry,
    },
  };
}

function handleApprove(opts) {
  const rootDir = opts.root ?? process.cwd();
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const manifestAbs = confinePath(realRoot, opts.manifest ?? DEFAULT_MANIFEST_PATH, { mustExist: false });

  if (!opts.id || !ID_RE.test(opts.id)) {
    throw new CommandError("INVALID_ID", "--id is required and must match /^[a-z0-9-]{3,64}$/.", EXIT_CONFIG);
  }
  if (typeof opts.by !== "string" || opts.by.trim().length === 0) {
    throw new CommandError("MISSING_APPROVER", "--by is required for approve.", EXIT_CONFIG);
  }

  const caps = resolveCapabilities(realRoot, opts.capabilities);
  const humanLitSet = new Set(caps.humanLitTags);
  const manifest = loadManifest(manifestAbs, { createIfMissing: false });
  const entry = manifest.assets.find((a) => a.id === opts.id);
  if (!entry) {
    throw new CommandError("ASSET_NOT_FOUND", `Asset "${opts.id}" not found in manifest.`, EXIT_FAIL);
  }

  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  if (!tags.some((t) => humanLitSet.has(t))) {
    throw new CommandError(
      "APPROVE_NOT_NEEDED",
      `Asset "${opts.id}" has no Human-Lit tags and does not require manual approval.`,
      EXIT_FAIL
    );
  }

  const nowIso = parseTimestamp(opts.now);
  const approval = {
    approvedBy: opts.by.trim(),
    approvedAt: nowIso,
    sha256AtApproval: entry.sha256,
  };
  if (opts.note !== undefined && opts.note.trim().length > 0) {
    approval.note = opts.note.trim();
  }
  if (entry.briefSha256 !== undefined) {
    approval.briefSha256AtApproval = entry.briefSha256;
  }

  entry.approval = approval;
  writeManifestAtomic(manifestAbs, manifest);

  return {
    exitCode: EXIT_PASS,
    output: {
      ok: true,
      action: "approve",
      id: entry.id,
      manifest: toPosixRel(realRoot, manifestAbs),
      approval,
    },
  };
}

function handleRemove(opts) {
  const rootDir = opts.root ?? process.cwd();
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const manifestAbs = confinePath(realRoot, opts.manifest ?? DEFAULT_MANIFEST_PATH, { mustExist: false });

  if (!opts.id || !ID_RE.test(opts.id)) {
    throw new CommandError("INVALID_ID", "--id is required and must match /^[a-z0-9-]{3,64}$/.", EXIT_CONFIG);
  }

  const manifest = loadManifest(manifestAbs, { createIfMissing: false });
  const idx = manifest.assets.findIndex((a) => a.id === opts.id);
  if (idx < 0) {
    throw new CommandError("ASSET_NOT_FOUND", `Asset "${opts.id}" not found in manifest.`, EXIT_FAIL);
  }

  manifest.assets.splice(idx, 1);
  writeManifestAtomic(manifestAbs, manifest);

  return {
    exitCode: EXIT_PASS,
    output: {
      ok: true,
      action: "remove",
      id: opts.id,
      manifest: toPosixRel(realRoot, manifestAbs),
    },
  };
}

export function runRecordAsset(argv, { maxImageBytes = MAX_IMAGE_BYTES, maxAssets = MAX_MANIFEST_ASSETS } = {}) {
  try {
    const { subcommand, opts } = parseCliArgs(argv);
    if (subcommand === "ingest") {
      return handleIngest(opts, { maxImageBytes, maxAssets });
    }
    if (subcommand === "approve") {
      return handleApprove(opts);
    }
    return handleRemove(opts);
  } catch (err) {
    const code = err?.code || "CONFIG_ERROR";
    const exitCode = typeof err?.exitCode === "number" ? err.exitCode : EXIT_CONFIG;
    return {
      exitCode,
      output: {
        ok: false,
        code,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

/* node:coverage disable */
if (isDirectExecution(process.argv[1], import.meta.url)) {
  const argv = process.argv.slice(2);
  const wantsJson = argv.includes("--json");
  const { exitCode, output } = runRecordAsset(argv);
  if (wantsJson) {
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  } else if (output.ok) {
    process.stdout.write(`${output.action}: ${output.id} -> ${output.manifest}\n`);
  } else {
    process.stderr.write(`[${output.code}] ${output.message}\n`);
  }
  process.exit(exitCode);
}
/* node:coverage enable */
