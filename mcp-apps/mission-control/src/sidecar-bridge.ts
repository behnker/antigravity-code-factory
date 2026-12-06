import * as fs from "node:fs";
import * as path from "node:path";
import {
  DEFAULT_SUBPROCESS_TIMEOUT_MS,
  defaultPythonRunner,
  resolvePluginScript,
  type PythonRunner,
} from "./checkpoint-bridge.js";
import { readAutoMemoryMeter, type AutoMemoryMeter } from "./memory-reader.js";
import { redactDeep, redactSecrets, sanitizeText } from "./redaction.js";
import { resolvePluginRoot, resolveStateRoot, validateWorkspaceRoot } from "./workspace-guard.js";

export const MAX_AUDIT_LIMIT = 100;
export const DEFAULT_AUDIT_LIMIT = 25;
export const MAX_DISTILL_NOTE_CHARS = 240;

export interface SidecarAuditEvent {
  timestamp: number;
  eventType: string;
  eventName: string;
  conversationId: string;
  hook: string;
  toolName: string;
  status: string;
  summary: string;
  projectDir: string;
}

export interface SidecarStatusResult {
  ok: boolean;
  running: boolean;
  pid: number | null;
  socketPath: string | null;
  spoolCount: number;
  auditBytes: number;
  stateRootSource: string;
  stateRootSafe: boolean;
  autoMemory: AutoMemoryMeter;
  recentEvents: SidecarAuditEvent[];
  warning?: string;
}

export interface SidecarEventsResult {
  ok: boolean;
  total: number;
  limit: number;
  offset: number;
  eventNameFilter: string | null;
  events: SidecarAuditEvent[];
}

export interface SidecarDistillResult {
  ok: boolean;
  workspaceRoot: string;
  path?: string;
  lines?: number;
  bytes?: number;
  managedBullets?: number;
  reason?: string;
  autoMemory: AutoMemoryMeter;
}

export interface SidecarBridgeOptions {
  pluginRoot?: string;
  env?: Record<string, string | undefined>;
  runner?: PythonRunner;
  timeoutMs?: number;
}

function normalizeAuditEvent(raw: Record<string, unknown>): SidecarAuditEvent {
  return {
    timestamp: typeof raw.timestamp === "number" ? raw.timestamp : 0,
    eventType: sanitizeText(raw.eventType, 32),
    eventName: sanitizeText(raw.eventName, 64),
    conversationId: sanitizeText(raw.conversationId, 128),
    hook: sanitizeText(raw.hook, 64),
    toolName: sanitizeText(raw.toolName, 64),
    status: sanitizeText(raw.status, 32) || "ok",
    summary: sanitizeText(raw.summary, 600),
    projectDir: sanitizeText(raw.projectDir, 260),
  };
}

/**
 * Safely reads `telemetry-audit.jsonl` from the validated state root
 * (rejecting symlinks, non-regular files, and escaping paths), returning
 * newest-first redacted events.
 */
export function readBoundedAuditEvents(
  stateRootPath: string,
  options: { limit?: number; offset?: number; eventName?: string } = {},
): { total: number; events: SidecarAuditEvent[] } {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? DEFAULT_AUDIT_LIMIT), MAX_AUDIT_LIMIT));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const filterName = options.eventName?.trim() || null;

  const auditPath = path.join(stateRootPath, "telemetry-audit.jsonl");
  try {
    const dirStat = fs.lstatSync(stateRootPath);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return { total: 0, events: [] };
    }
    const fileStat = fs.lstatSync(auditPath);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      return { total: 0, events: [] };
    }
    const canonicalDir = fs.realpathSync(stateRootPath);
    const canonicalFile = fs.realpathSync(auditPath);
    if (path.dirname(canonicalFile) !== canonicalDir) {
      return { total: 0, events: [] };
    }

    const rawText = fs.readFileSync(canonicalFile, "utf8");
    const parsed: SidecarAuditEvent[] = [];
    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
        const normalized = normalizeAuditEvent(obj as Record<string, unknown>);
        if (filterName && normalized.eventName !== filterName) continue;
        parsed.push(normalized);
      } catch {
        // Ignore malformed NDJSON line safely
      }
    }

    // Newest first
    parsed.reverse();
    const total = parsed.length;
    return {
      total,
      events: parsed.slice(offset, offset + limit),
    };
  } catch {
    return { total: 0, events: [] };
  }
}

export class SidecarBridge {
  private readonly pluginRoot: string;
  private readonly env: Record<string, string | undefined>;
  private readonly runner: PythonRunner;
  private readonly timeoutMs: number;

  constructor(options: SidecarBridgeOptions = {}) {
    this.pluginRoot = options.pluginRoot ?? resolvePluginRoot(options.env);
    this.env = options.env ?? process.env;
    this.runner = options.runner ?? defaultPythonRunner;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SUBPROCESS_TIMEOUT_MS;
  }

  private getSidecarScript(): string {
    return resolvePluginScript(this.pluginRoot, path.join("sidecars", "telemetry-memory", "sidecar.py"));
  }

  async getStatus(params: {
    workspaceRoot: string;
    auditLimit?: number;
  }): Promise<SidecarStatusResult> {
    const canonicalRoot = validateWorkspaceRoot(params.workspaceRoot);
    const auditLimit = Math.max(1, Math.min(Math.floor(params.auditLimit ?? DEFAULT_AUDIT_LIMIT), MAX_AUDIT_LIMIT));
    const stateRootInfo = resolveStateRoot(this.env);
    const autoMemory = readAutoMemoryMeter(canonicalRoot);

    let running = false;
    let pid: number | null = null;
    let socketPath: string | null = null;
    let spoolCount = 0;
    let auditBytes = 0;
    let warning = stateRootInfo.warning;

    try {
      const script = this.getSidecarScript();
      const childEnv: Record<string, string | undefined> = { ...this.env };
      if (!childEnv.PLUGIN_DATA && stateRootInfo.safe) {
        childEnv.PLUGIN_DATA = stateRootInfo.path;
      }
      const run = await this.runner(script, ["status", "--json"], {
        cwd: canonicalRoot,
        env: childEnv,
        timeoutMs: this.timeoutMs,
      });
      if (!run.timedOut && run.exitCode === 0 && run.stdout.trim()) {
        const obj = JSON.parse(run.stdout.trim()) as Record<string, unknown>;
        running = Boolean(obj.running);
        pid = typeof obj.pid === "number" ? obj.pid : null;
        socketPath = typeof obj.socketPath === "string" ? sanitizeText(obj.socketPath, 260) : null;
        spoolCount = typeof obj.spoolCount === "number" ? obj.spoolCount : 0;
        auditBytes = typeof obj.auditBytes === "number" ? obj.auditBytes : 0;
      } else if (run.timedOut) {
        warning = warning ? `${warning}; sidecar status timed out` : "sidecar status timed out";
      }
    } catch (err) {
      const msg = err instanceof Error ? redactSecrets(err.message) : "sidecar status unavailable";
      warning = warning ? `${warning}; ${msg}` : msg;
    }

    const recent = stateRootInfo.safe
      ? readBoundedAuditEvents(stateRootInfo.path, { limit: auditLimit }).events
      : [];

    return redactDeep({
      ok: true,
      running,
      pid,
      socketPath,
      spoolCount,
      auditBytes,
      stateRootSource: stateRootInfo.source,
      stateRootSafe: stateRootInfo.safe,
      autoMemory,
      recentEvents: recent,
      ...(warning ? { warning: sanitizeText(warning, 300) } : {}),
    });
  }

  getEvents(params: {
    limit?: number;
    offset?: number;
    eventName?: string;
  }): SidecarEventsResult {
    const limit = Math.max(1, Math.min(Math.floor(params.limit ?? DEFAULT_AUDIT_LIMIT), MAX_AUDIT_LIMIT));
    const offset = Math.max(0, Math.floor(params.offset ?? 0));
    const eventName = params.eventName?.trim() || null;
    const stateRootInfo = resolveStateRoot(this.env);
    if (!stateRootInfo.safe) {
      return {
        ok: true,
        total: 0,
        limit,
        offset,
        eventNameFilter: eventName,
        events: [],
      };
    }

    const { total, events } = readBoundedAuditEvents(stateRootInfo.path, {
      limit,
      offset,
      eventName: eventName ?? undefined,
    });
    return redactDeep({
      ok: true,
      total,
      limit,
      offset,
      eventNameFilter: eventName,
      events,
    });
  }

  async distillNote(params: { workspaceRoot: string; note: string }): Promise<SidecarDistillResult> {
    const canonicalRoot = validateWorkspaceRoot(params.workspaceRoot);
    const cleanedNote = sanitizeText(params.note, MAX_DISTILL_NOTE_CHARS);
    if (!cleanedNote) {
      return {
        ok: false,
        workspaceRoot: canonicalRoot,
        reason: "empty_note",
        autoMemory: readAutoMemoryMeter(canonicalRoot),
      };
    }

    const script = this.getSidecarScript();
    const stateRootInfo = resolveStateRoot(this.env);
    const childEnv: Record<string, string | undefined> = { ...this.env };
    if (!childEnv.PLUGIN_DATA && stateRootInfo.safe) {
      childEnv.PLUGIN_DATA = stateRootInfo.path;
    }

    const run = await this.runner(
      script,
      ["distill", "--project-dir", canonicalRoot, "--note", cleanedNote, "--json"],
      {
        cwd: canonicalRoot,
        env: childEnv,
        timeoutMs: this.timeoutMs,
      },
    );

    const autoMemory = readAutoMemoryMeter(canonicalRoot);
    if (run.timedOut) {
      return {
        ok: false,
        workspaceRoot: canonicalRoot,
        reason: "timeout",
        autoMemory,
      };
    }

    try {
      const parsed = JSON.parse(run.stdout.trim()) as Record<string, unknown>;
      return redactDeep({
        ok: Boolean(parsed.ok),
        workspaceRoot: canonicalRoot,
        ...(typeof parsed.path === "string" ? { path: sanitizeText(parsed.path, 400) } : {}),
        ...(typeof parsed.lines === "number" ? { lines: parsed.lines } : {}),
        ...(typeof parsed.bytes === "number" ? { bytes: parsed.bytes } : {}),
        ...(typeof parsed.managedBullets === "number"
          ? { managedBullets: parsed.managedBullets }
          : {}),
        ...(typeof parsed.reason === "string" ? { reason: sanitizeText(parsed.reason, 200) } : {}),
        autoMemory,
      });
    } catch {
      return {
        ok: false,
        workspaceRoot: canonicalRoot,
        reason: sanitizeText(run.stderr || run.stdout || "distill_failed", 200),
        autoMemory,
      };
    }
  }
}
