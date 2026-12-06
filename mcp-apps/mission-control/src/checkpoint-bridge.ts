import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { redactDeep, redactSecrets, sanitizeText, truncateUtf8 } from "./redaction.js";
import { resolvePluginRoot, validateWorkspaceRoot } from "./workspace-guard.js";

export const SHA_RE = /^[0-9a-f]{7,40}$/;
export const CHECKPOINT_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
export const CONVERSATION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export const DEFAULT_SUBPROCESS_TIMEOUT_MS = 5_000;
export const MAX_DIFF_BYTES = 512 * 1024; // 512 KiB
export const DEFAULT_CONFIRMATION_TTL_MS = 120_000; // 120s
const MAX_SUBPROCESS_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_ACTIVE_TOKENS = 200;

export class CheckpointBridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CheckpointBridgeError";
    this.code = code;
  }
}

export interface PythonRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type PythonRunner = (
  scriptPath: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string | undefined>; timeoutMs: number },
) => Promise<PythonRunResult>;

export function validateSha(sha: string): string {
  if (typeof sha !== "string" || !SHA_RE.test(sha)) {
    throw new CheckpointBridgeError(
      "INVALID_SHA",
      "Invalid git SHA: must match ^[0-9a-f]{7,40}$ without flags.",
    );
  }
  return sha;
}

export function validateCheckpointId(id: string): string {
  if (typeof id !== "string" || id.startsWith("-") || !CHECKPOINT_ID_RE.test(id)) {
    throw new CheckpointBridgeError(
      "INVALID_CHECKPOINT_ID",
      "Invalid checkpoint ID: must match ^[A-Za-z0-9._-]{1,64}$ without leading dash.",
    );
  }
  return id;
}

export function validateConversationId(conversationId: string): string {
  if (typeof conversationId !== "string" || !CONVERSATION_ID_RE.test(conversationId)) {
    throw new CheckpointBridgeError(
      "INVALID_CONVERSATION_ID",
      "Invalid conversationId: must match ^[A-Za-z0-9_-]{1,128}$.",
    );
  }
  return conversationId;
}

/**
 * Resolves a plugin Python script canonically inside `pluginRoot` via realpathSync
 * so symlink escapes cannot hijack subprocess targets.
 */
export function resolvePluginScript(pluginRoot: string, relativeScriptPath: string): string {
  const canonicalPlugin = fs.realpathSync(pluginRoot);
  const candidate = path.resolve(canonicalPlugin, relativeScriptPath);
  if (!fs.existsSync(candidate)) {
    throw new CheckpointBridgeError(
      "SCRIPT_NOT_FOUND",
      `Plugin script not found: ${relativeScriptPath}`,
    );
  }
  const canonicalScript = fs.realpathSync(candidate);
  const rootPrefix = canonicalPlugin.endsWith(path.sep) ? canonicalPlugin : `${canonicalPlugin}${path.sep}`;
  if (!canonicalScript.startsWith(rootPrefix)) {
    throw new CheckpointBridgeError(
      "SCRIPT_OUTSIDE_PLUGIN",
      `Refusing script outside plugin root: ${relativeScriptPath}`,
    );
  }
  const st = fs.statSync(canonicalScript);
  if (!st.isFile()) {
    throw new CheckpointBridgeError("SCRIPT_NOT_FILE", `Target is not a regular file: ${relativeScriptPath}`);
  }
  return canonicalScript;
}

/**
 * Default safe Python runner using `spawn("python3", ..., { shell: false })`
 * with explicit timeout (<= 5000ms) and bounded stdout/stderr buffers.
 */
export const defaultPythonRunner: PythonRunner = (scriptPath, args, options) =>
  new Promise<PythonRunResult>((resolve, reject) => {
    const timeoutMs = Math.max(250, Math.min(options.timeoutMs, DEFAULT_SUBPROCESS_TIMEOUT_MS));
    const child = spawn("python3", [scriptPath, ...args], {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Uint8Array[] = [];
    const stderrChunks: Uint8Array[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!child.killed) {
          child.kill("SIGKILL");
        }
      }, 500);
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Uint8Array | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      if (stdoutBytes + buf.byteLength <= MAX_SUBPROCESS_OUTPUT_BYTES) {
        stdoutChunks.push(buf);
        stdoutBytes += buf.byteLength;
      }
    });

    child.stderr?.on("data", (chunk: Uint8Array | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      if (stderrBytes + buf.byteLength <= MAX_SUBPROCESS_OUTPUT_BYTES) {
        stderrChunks.push(buf);
        stderrBytes += buf.byteLength;
      }
    });

    child.on("error", (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new CheckpointBridgeError("SPAWN_FAILED", `Failed to execute python3: ${err.message}`));
    });

    child.on("close", (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        timedOut,
      });
    });
  });

export interface ConfirmationBinding {
  workspaceRoot: string;
  targetSha: string;
  checkpointId: string;
}

interface StoredToken extends ConfirmationBinding {
  token: string;
  expiresAtMs: number;
}

/**
 * Single-use confirmation token store bound strictly to
 * `(workspaceRoot, targetSha, checkpointId)` with a 120s TTL.
 */
export class ConfirmationTokenStore {
  private readonly tokens = new Map<string, StoredToken>();
  private readonly nowMs: () => number;
  private readonly ttlMs: number;

  constructor(options: { nowMs?: () => number; ttlMs?: number } = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.ttlMs = options.ttlMs ?? DEFAULT_CONFIRMATION_TTL_MS;
  }

  private pruneExpired(): void {
    const now = this.nowMs();
    for (const [key, entry] of this.tokens.entries()) {
      if (now > entry.expiresAtMs) {
        this.tokens.delete(key);
      }
    }
  }

  issue(binding: ConfirmationBinding): {
    token: string;
    expiresAt: string;
    ttlSeconds: number;
  } {
    this.pruneExpired();
    if (this.tokens.size >= MAX_ACTIVE_TOKENS) {
      const oldestKey = this.tokens.keys().next().value;
      if (oldestKey !== undefined) {
        this.tokens.delete(oldestKey);
      }
    }

    const token = crypto.randomBytes(24).toString("base64url");
    const expiresAtMs = this.nowMs() + this.ttlMs;
    this.tokens.set(token, {
      token,
      workspaceRoot: binding.workspaceRoot,
      targetSha: binding.targetSha,
      checkpointId: binding.checkpointId,
      expiresAtMs,
    });

    return {
      token,
      expiresAt: new Date(expiresAtMs).toISOString(),
      ttlSeconds: Math.round(this.ttlMs / 1000),
    };
  }

  consume(
    candidateToken: string | undefined,
    binding: ConfirmationBinding,
  ): { valid: true } | { valid: false; reason: string } {
    this.pruneExpired();
    if (typeof candidateToken !== "string" || !candidateToken.trim()) {
      return { valid: false, reason: "missing_confirmation_token" };
    }

    const candidateBuf = Buffer.from(candidateToken.trim(), "utf8");
    let matchedKey: string | null = null;
    let matchedEntry: StoredToken | null = null;

    for (const [key, entry] of this.tokens.entries()) {
      const storedBuf = Buffer.from(key, "utf8");
      if (storedBuf.byteLength === candidateBuf.byteLength && crypto.timingSafeEqual(storedBuf, candidateBuf)) {
        matchedKey = key;
        matchedEntry = entry;
        break;
      }
    }

    if (!matchedKey || !matchedEntry) {
      return { valid: false, reason: "unknown_or_already_used_token" };
    }

    if (this.nowMs() > matchedEntry.expiresAtMs) {
      this.tokens.delete(matchedKey);
      return { valid: false, reason: "expired_confirmation_token" };
    }

    if (
      matchedEntry.workspaceRoot !== binding.workspaceRoot ||
      matchedEntry.targetSha !== binding.targetSha ||
      matchedEntry.checkpointId !== binding.checkpointId
    ) {
      return { valid: false, reason: "token_binding_mismatch" };
    }

    // Consume single-use token
    this.tokens.delete(matchedKey);
    return { valid: true };
  }

  size(): number {
    this.pruneExpired();
    return this.tokens.size;
  }
}

export interface CheckpointHeader {
  checkpointId: string;
  conversationId: string;
  kind: string;
  turnEpoch: number;
  stepIdx: number;
  timestamp: number;
  branch: string;
  headSha: string;
  snapshotSha: string;
  snapshotType: string;
  toolName: string;
  targetSummary: string;
  untrackedCount: number;
}

export interface CheckpointListResult {
  ok: boolean;
  workspaceRoot: string;
  count: number;
  limit: number;
  checkpoints: CheckpointHeader[];
  error?: string;
}

export interface CheckpointDiffResult {
  ok: boolean;
  workspaceRoot: string;
  sha: string;
  checkpointId: string;
  stat: boolean;
  hasChanges: boolean;
  diff: string;
  byteLength: number;
  truncated: boolean;
}

export interface CheckpointRestoreDryRunResult {
  ok: true;
  workspaceRoot: string;
  mode: "dry-run";
  applied: false;
  targetSha: string;
  checkpointId: string;
  wouldRestoreFiles: string[];
  untouchedFiles: string[];
  confirmationToken: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface CheckpointRestoreApplyResult {
  ok: true;
  workspaceRoot: string;
  mode: "apply";
  applied: true;
  targetSha: string;
  checkpointId: string;
  safetyCheckpointId: string;
  safetySnapshotSha: string;
  safetySnapshotType: string;
  restoredFiles: string[];
  untouchedFiles: string[];
}

export interface CheckpointBridgeOptions {
  pluginRoot?: string;
  env?: Record<string, string | undefined>;
  runner?: PythonRunner;
  tokenStore?: ConfirmationTokenStore;
  timeoutMs?: number;
}

function parseRewindJson(run: PythonRunResult, action: string): Record<string, unknown> {
  if (run.timedOut) {
    throw new CheckpointBridgeError("TIMEOUT", `cf-rewind ${action} timed out after 5s.`);
  }
  let parsed: Record<string, unknown> | null = null;
  const trimmed = run.stdout.trim();
  if (trimmed) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }

  if (run.exitCode !== 0) {
    const errMsg =
      (parsed && typeof parsed.error === "string" && parsed.error) ||
      run.stderr.trim() ||
      trimmed ||
      `cf-rewind ${action} exited with code ${String(run.exitCode)}`;
    throw new CheckpointBridgeError("REWIND_FAILED", redactSecrets(errMsg));
  }

  if (!parsed) {
    throw new CheckpointBridgeError(
      "INVALID_JSON",
      `cf-rewind ${action} returned non-JSON output.`,
    );
  }
  return parsed;
}

function normalizeHeader(raw: Record<string, unknown>): CheckpointHeader {
  return {
    checkpointId: sanitizeText(raw.checkpointId, 64),
    conversationId: sanitizeText(raw.conversationId, 128),
    kind: sanitizeText(raw.kind, 32) || "pre-turn",
    turnEpoch: typeof raw.turnEpoch === "number" ? raw.turnEpoch : 0,
    stepIdx: typeof raw.stepIdx === "number" ? raw.stepIdx : 0,
    timestamp: typeof raw.timestamp === "number" ? raw.timestamp : 0,
    branch: sanitizeText(raw.branch, 128),
    headSha: typeof raw.headSha === "string" && SHA_RE.test(raw.headSha) ? raw.headSha : "",
    snapshotSha: typeof raw.snapshotSha === "string" && SHA_RE.test(raw.snapshotSha) ? raw.snapshotSha : "",
    snapshotType: sanitizeText(raw.snapshotType, 32),
    toolName: sanitizeText(raw.toolName, 64),
    targetSummary: sanitizeText(raw.targetSummary, 200),
    untrackedCount: typeof raw.untrackedCount === "number" ? raw.untrackedCount : 0,
  };
}

export class CheckpointBridge {
  private readonly pluginRoot: string;
  private readonly env: Record<string, string | undefined>;
  private readonly runner: PythonRunner;
  readonly tokenStore: ConfirmationTokenStore;
  private readonly timeoutMs: number;

  constructor(options: CheckpointBridgeOptions = {}) {
    this.pluginRoot = options.pluginRoot ?? resolvePluginRoot(options.env);
    this.env = options.env ?? process.env;
    this.runner = options.runner ?? defaultPythonRunner;
    this.tokenStore = options.tokenStore ?? new ConfirmationTokenStore();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SUBPROCESS_TIMEOUT_MS;
  }

  private getRewindScript(): string {
    return resolvePluginScript(this.pluginRoot, path.join("skills", "cf-rewind", "scripts", "rewind.py"));
  }

  async listCheckpoints(params: {
    workspaceRoot: string;
    conversationId?: string;
    limit?: number;
  }): Promise<CheckpointListResult> {
    const canonicalRoot = validateWorkspaceRoot(params.workspaceRoot);
    const limit = Math.max(1, Math.min(Math.floor(params.limit ?? 20), 50));
    const args: string[] = ["list", "--cwd", canonicalRoot, "--limit", String(limit), "--json"];
    if (params.conversationId?.trim()) {
      args.push("--conversation-id", validateConversationId(params.conversationId.trim()));
    }

    const script = this.getRewindScript();
    const run = await this.runner(script, args, {
      cwd: canonicalRoot,
      env: this.env,
      timeoutMs: this.timeoutMs,
    });
    const parsed = parseRewindJson(run, "list");
    const rawItems = Array.isArray(parsed.checkpoints) ? parsed.checkpoints : [];
    const checkpoints = rawItems
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .slice(0, limit)
      .map(normalizeHeader);

    return {
      ok: true,
      workspaceRoot: canonicalRoot,
      count: checkpoints.length,
      limit,
      checkpoints,
    };
  }

  async diffCheckpoint(params: {
    workspaceRoot: string;
    id?: string;
    sha?: string;
    conversationId?: string;
    stat?: boolean;
  }): Promise<CheckpointDiffResult> {
    const canonicalRoot = validateWorkspaceRoot(params.workspaceRoot);
    if (params.id && params.sha) {
      throw new CheckpointBridgeError("AMBIGUOUS_TARGET", "Specify either 'id' or 'sha', not both.");
    }
    const args: string[] = ["diff", "--cwd", canonicalRoot, "--json"];
    if (params.id?.trim()) {
      args.push("--id", validateCheckpointId(params.id.trim()));
    } else if (params.sha?.trim()) {
      args.push("--sha", validateSha(params.sha.trim()));
    } else {
      args.push("--latest");
    }
    if (params.conversationId?.trim()) {
      args.push("--conversation-id", validateConversationId(params.conversationId.trim()));
    }
    if (params.stat) {
      args.push("--stat");
    }

    const script = this.getRewindScript();
    const run = await this.runner(script, args, {
      cwd: canonicalRoot,
      env: this.env,
      timeoutMs: this.timeoutMs,
    });
    const parsed = parseRewindJson(run, "diff");
    const rawDiff = typeof parsed.diff === "string" ? parsed.diff : "";
    const redactedDiff = redactSecrets(rawDiff);
    const bounded = truncateUtf8(redactedDiff, MAX_DIFF_BYTES);

    return {
      ok: true,
      workspaceRoot: canonicalRoot,
      sha: typeof parsed.sha === "string" ? parsed.sha : "",
      checkpointId: sanitizeText(parsed.checkpointId, 64),
      stat: Boolean(parsed.stat),
      hasChanges: Boolean(parsed.hasChanges),
      diff: bounded.text,
      byteLength: bounded.byteLength,
      truncated: bounded.truncated,
    };
  }

  async restoreCheckpoint(params: {
    workspaceRoot: string;
    id?: string;
    sha?: string;
    conversationId?: string;
    apply?: boolean;
    confirmationToken?: string;
  }): Promise<CheckpointRestoreDryRunResult | CheckpointRestoreApplyResult> {
    const canonicalRoot = validateWorkspaceRoot(params.workspaceRoot);
    if (params.id && params.sha) {
      throw new CheckpointBridgeError("AMBIGUOUS_TARGET", "Specify either 'id' or 'sha', not both.");
    }

    const selectorArgs: string[] = [];
    if (params.id?.trim()) {
      selectorArgs.push("--id", validateCheckpointId(params.id.trim()));
    } else if (params.sha?.trim()) {
      selectorArgs.push("--sha", validateSha(params.sha.trim()));
    } else {
      selectorArgs.push("--latest");
    }
    if (params.conversationId?.trim()) {
      selectorArgs.push("--conversation-id", validateConversationId(params.conversationId.trim()));
    }

    const applyRequested = params.apply === true;
    if (applyRequested && (!params.confirmationToken || !params.confirmationToken.trim())) {
      throw new CheckpointBridgeError(
        "CONFIRMATION_REQUIRED",
        "Refusing restore --apply without a valid single-use confirmationToken obtained from dry-run.",
      );
    }

    const script = this.getRewindScript();

    // Phase 1 (always run dry-run first to canonically resolve targetSha & checkpointId)
    const dryRunArgs = ["restore", "--dry-run", "--cwd", canonicalRoot, ...selectorArgs, "--json"];
    const dryRunProc = await this.runner(script, dryRunArgs, {
      cwd: canonicalRoot,
      env: this.env,
      timeoutMs: this.timeoutMs,
    });
    const dryParsed = parseRewindJson(dryRunProc, "restore --dry-run");
    const targetSha = typeof dryParsed.targetSha === "string" ? validateSha(dryParsed.targetSha) : "";
    let checkpointId = "";
    if (dryParsed.checkpointId !== undefined && dryParsed.checkpointId !== null) {
      if (typeof dryParsed.checkpointId !== "string") {
        throw new CheckpointBridgeError(
          "INVALID_CHECKPOINT_ID",
          "cf-rewind dry-run returned non-string checkpointId.",
        );
      }
      const trimmedId = dryParsed.checkpointId.trim();
      if (trimmedId) {
        checkpointId = validateCheckpointId(trimmedId);
      }
    }

    if (!applyRequested) {
      const issued = this.tokenStore.issue({
        workspaceRoot: canonicalRoot,
        targetSha,
        checkpointId,
      });
      return redactDeep({
        ok: true as const,
        workspaceRoot: canonicalRoot,
        mode: "dry-run" as const,
        applied: false as const,
        targetSha,
        checkpointId,
        wouldRestoreFiles: Array.isArray(dryParsed.wouldRestoreFiles)
          ? dryParsed.wouldRestoreFiles.map((f) => sanitizeText(f, 260)).filter(Boolean)
          : [],
        untouchedFiles: Array.isArray(dryParsed.untouchedFiles)
          ? dryParsed.untouchedFiles.map((f) => sanitizeText(f, 260)).filter(Boolean)
          : [],
        confirmationToken: issued.token,
        expiresAt: issued.expiresAt,
        ttlSeconds: issued.ttlSeconds,
      });
    }

    // Phase 2: strictly validate and consume single-use token bound to (workspaceRoot, targetSha, checkpointId)
    const verification = this.tokenStore.consume(params.confirmationToken, {
      workspaceRoot: canonicalRoot,
      targetSha,
      checkpointId,
    });
    if (!verification.valid) {
      throw new CheckpointBridgeError(
        "INVALID_CONFIRMATION_TOKEN",
        `Restore --apply rejected (${verification.reason}). Run dry-run again to obtain a fresh single-use token.`,
      );
    }

    const applyTargetArgs = checkpointId
      ? ["--id", validateCheckpointId(checkpointId)]
      : ["--sha", validateSha(targetSha)];
    if (params.conversationId?.trim()) {
      applyTargetArgs.push("--conversation-id", validateConversationId(params.conversationId.trim()));
    }
    const applyArgs = ["restore", "--apply", "--cwd", canonicalRoot, ...applyTargetArgs, "--json"];
    const applyProc = await this.runner(script, applyArgs, {
      cwd: canonicalRoot,
      env: this.env,
      timeoutMs: this.timeoutMs,
    });
    const applyParsed = parseRewindJson(applyProc, "restore --apply");

    return redactDeep({
      ok: true as const,
      workspaceRoot: canonicalRoot,
      mode: "apply" as const,
      applied: true as const,
      targetSha: typeof applyParsed.targetSha === "string" ? applyParsed.targetSha : targetSha,
      checkpointId: sanitizeText(applyParsed.checkpointId, 64) || checkpointId,
      safetyCheckpointId: sanitizeText(applyParsed.safetyCheckpointId, 64),
      safetySnapshotSha: typeof applyParsed.safetySnapshotSha === "string" ? applyParsed.safetySnapshotSha : "",
      safetySnapshotType: sanitizeText(applyParsed.safetySnapshotType, 32),
      restoredFiles: Array.isArray(applyParsed.restoredFiles)
        ? applyParsed.restoredFiles.map((f) => sanitizeText(f, 260)).filter(Boolean)
        : [],
      untouchedFiles: Array.isArray(applyParsed.untouchedFiles)
        ? applyParsed.untouchedFiles.map((f) => sanitizeText(f, 260)).filter(Boolean)
        : [],
    });
  }
}
