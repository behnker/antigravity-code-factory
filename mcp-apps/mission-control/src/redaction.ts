/**
 * Secret & ANSI redaction plus byte-size enforcement matching
 * hooks/hook_state.py (`SECRET_REDACTION_PATTERNS`) and Antigravity's
 * 1 MiB CallToolResult trajectory cap.
 */

export const TRAJECTORY_HARD_CAP_BYTES = 1_048_576; // 1 MiB
export const DEFAULT_BOUND_BYTES = 900_000;
export const OPEN_TOOL_MAX_BYTES = 65_536; // 64 KiB
export const REDACTION_PLACEHOLDER = "[REDACTED_SECRET]";

// Matches ANSI CSI and OSC escape sequences (parity with hooks/hook_state.py).
// eslint-disable-next-line no-control-regex
export const ANSI_ESCAPE_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

// Secret redaction patterns mirroring hooks/hook_state.py SECRET_REDACTION_PATTERNS.
export const SECRET_REDACTION_PATTERNS: readonly RegExp[] = [
  /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----[\s\S]*?-----END\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----/g,
  /-----BEGIN\s+(?:[A-Z0-9]+\s+)?PRIVATE\s+KEY-----/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  /\b[sr]k_live_[A-Za-z0-9]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^:\s"'`/]+:[^@\s"'`]+@[^\s"'`]+/gi,
];

export function stripAnsi(text: string): string {
  if (!text) return "";
  return text.replace(/\x00/g, "").replace(ANSI_ESCAPE_RE, "");
}

export function redactSecrets(text: string): string {
  if (!text) return "";
  let cleaned = stripAnsi(text);
  for (const pattern of SECRET_REDACTION_PATTERNS) {
    pattern.lastIndex = 0;
    cleaned = cleaned.replace(pattern, REDACTION_PLACEHOLDER);
  }
  return cleaned;
}

export function sanitizeText(text: unknown, maxChars = 0): string {
  if (typeof text !== "string" || !text) return "";
  const cleaned = redactSecrets(text).trim();
  if (maxChars > 0 && cleaned.length > maxChars) {
    if (maxChars <= 3) return cleaned.slice(0, maxChars);
    return `${cleaned.slice(0, maxChars - 3).trimEnd()}...`;
  }
  return cleaned;
}

export function truncateUtf8(
  text: string,
  maxBytes: number,
): { text: string; byteLength: number; truncated: boolean } {
  const safeMax = Math.max(0, Math.floor(maxBytes));
  const fullBytes = Buffer.byteLength(text, "utf8");
  if (fullBytes <= safeMax) {
    return { text, byteLength: fullBytes, truncated: false };
  }
  if (safeMax === 0) {
    return { text: "", byteLength: 0, truncated: true };
  }
  // Binary search UTF-8 safe string slice under maxBytes
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(text.slice(0, mid), "utf8") <= safeMax) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  // Avoid splitting a surrogate pair
  if (lo > 0) {
    const code = text.charCodeAt(lo - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      lo -= 1;
    }
  }
  const sliced = text.slice(0, lo);
  return {
    text: sliced,
    byteLength: Buffer.byteLength(sliced, "utf8"),
    truncated: true,
  };
}

export function redactDeep<T>(value: T, depth = 0): T {
  if (depth > 12 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactSecrets(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item, depth + 1)) as unknown as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactDeep(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

export interface BoundedPayloadResult<T> {
  payload: T;
  byteLength: number;
  truncated: boolean;
}

/**
 * Redacts all strings in `payload` and enforces a strict UTF-8 JSON byte limit
 * strictly below Antigravity's 1 MiB trajectory cap.
 */
export function boundByteResult<T extends Record<string, unknown>>(
  payload: T,
  maxBytes = DEFAULT_BOUND_BYTES,
): BoundedPayloadResult<T> {
  const effectiveMax = Math.min(Math.max(1024, maxBytes), TRAJECTORY_HARD_CAP_BYTES - 16_384);
  const redacted = redactDeep(payload);
  const serialized = JSON.stringify(redacted);
  const byteLength = Buffer.byteLength(serialized, "utf8");
  if (byteLength <= effectiveMax) {
    return { payload: redacted, byteLength, truncated: false };
  }

  // Progressively trim large string or array fields until under ceiling.
  const trimmed: Record<string, unknown> = { ...redacted, truncated: true };
  for (const key of Object.keys(trimmed)) {
    const val = trimmed[key];
    if (typeof val === "string" && Buffer.byteLength(val, "utf8") > 4096) {
      const cut = truncateUtf8(val, Math.max(1024, Math.floor(effectiveMax / 3)));
      trimmed[key] = cut.text;
    } else if (Array.isArray(val) && val.length > 20) {
      trimmed[key] = val.slice(0, 20);
    }
    const nowBytes = Buffer.byteLength(JSON.stringify(trimmed), "utf8");
    if (nowBytes <= effectiveMax) {
      return {
        payload: trimmed as T,
        byteLength: nowBytes,
        truncated: true,
      };
    }
  }

  // Last-resort minimal compact envelope
  const minimal: Record<string, unknown> = {
    truncated: true,
    error: "Payload exceeded byte cap and was compacted.",
  };
  if (typeof trimmed.workspaceRoot === "string") {
    minimal.workspaceRoot = trimmed.workspaceRoot;
  }
  if (typeof trimmed.pluginVersion === "string") {
    minimal.pluginVersion = trimmed.pluginVersion;
  }
  const minBytes = Buffer.byteLength(JSON.stringify(minimal), "utf8");
  return {
    payload: minimal as T,
    byteLength: minBytes,
    truncated: true,
  };
}
