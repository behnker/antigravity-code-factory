import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MAX_UI_HTML_BYTES = 10 * 1024 * 1024; // 10 MiB host cap

export class WorkspaceGuardError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WorkspaceGuardError";
    this.code = code;
  }
}

export function getCurrentUid(): string {
  if (typeof process.getuid === "function") {
    try {
      return String(process.getuid());
    } catch {
      // fall through
    }
  }
  return "user";
}

/**
 * Symlink-safe plugin root resolution matching Spec §2.1 & §3.1:
 * Honors `PLUGIN_ROOT` if valid, otherwise walks up from the canonical module
 * path so symlinked `~/.gemini/config/plugins/code-factory` installations
 * always resolve canonical scripts.
 */
export function resolvePluginRoot(
  env: Record<string, string | undefined> = process.env,
  moduleUrl: string = import.meta.url,
): string {
  const envRoot = env.PLUGIN_ROOT?.trim();
  if (envRoot) {
    try {
      const canonical = fs.realpathSync(envRoot);
      if (fs.statSync(canonical).isDirectory()) {
        return canonical;
      }
    } catch {
      // fall back to module path resolution
    }
  }

  let current = path.dirname(fs.realpathSync(fileURLToPath(moduleUrl)));
  for (let depth = 0; depth < 6; depth += 1) {
    const hasRewind = fs.existsSync(path.join(current, "skills", "cf-rewind", "scripts", "rewind.py"));
    const hasPluginJson = fs.existsSync(path.join(current, "plugin.json"));
    if (hasRewind || hasPluginJson) {
      return fs.realpathSync(current);
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  const fallback = path.resolve(path.dirname(fs.realpathSync(fileURLToPath(moduleUrl))), "..", "..", "..");
  return fs.realpathSync(fallback);
}

/**
 * Resolves the `mcp-apps/mission-control` package directory canonically.
 */
export function resolveMissionControlRoot(
  pluginRoot?: string,
  moduleUrl: string = import.meta.url,
): string {
  const root = pluginRoot ?? resolvePluginRoot(process.env, moduleUrl);
  const candidate = path.join(root, "mcp-apps", "mission-control");
  if (fs.existsSync(candidate)) {
    return fs.realpathSync(candidate);
  }
  return fs.realpathSync(path.resolve(path.dirname(fs.realpathSync(fileURLToPath(moduleUrl))), ".."));
}

export interface PrivateDirCheck {
  ok: boolean;
  path: string;
  reason?: string;
}

/**
 * Validates that a state directory is not a symlink, is a directory (when
 * present), and on POSIX has strict 0700 permissions (matching hook_state.py).
 */
export function validatePrivateDir(dirPath: string): PrivateDirCheck {
  const expanded = dirPath.trim();
  if (!expanded) {
    return { ok: false, path: "", reason: "empty_path" };
  }
  try {
    const lst = fs.lstatSync(expanded);
    if (lst.isSymbolicLink()) {
      return { ok: false, path: expanded, reason: "symlink_rejected" };
    }
    if (!lst.isDirectory()) {
      return { ok: false, path: expanded, reason: "not_a_directory" };
    }
    if (process.platform !== "win32") {
      const mode = lst.mode & 0o777;
      if (mode !== 0o700) {
        return { ok: false, path: expanded, reason: `insecure_mode_${mode.toString(8)}` };
      }
      if (typeof process.getuid === "function" && lst.uid !== process.getuid()) {
        return { ok: false, path: expanded, reason: "uid_mismatch" };
      }
    }
    return { ok: true, path: fs.realpathSync(expanded) };
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ENOENT") {
      // Non-existent dir is safe to report as not yet initialized (read-only path).
      return { ok: true, path: path.resolve(expanded), reason: "not_created_yet" };
    }
    return { ok: false, path: expanded, reason: "stat_failed" };
  }
}

/**
 * Resolves the Code Factory state root identically to hooks/hook_state.py:
 * `PLUGIN_DATA` -> `ANTIGRAVITY_EXECUTABLE_DATA_DIR` -> `${tmpdir}/code-factory-state-${uid}`
 * rejecting symlinks and non-0700 directories.
 */
export function resolveStateRoot(
  env: Record<string, string | undefined> = process.env,
): { path: string; source: "PLUGIN_DATA" | "ANTIGRAVITY_EXECUTABLE_DATA_DIR" | "tmpdir"; safe: boolean; warning?: string } {
  const candidates: Array<{
    source: "PLUGIN_DATA" | "ANTIGRAVITY_EXECUTABLE_DATA_DIR" | "tmpdir";
    value: string;
  }> = [];

  if (env.PLUGIN_DATA?.trim()) {
    candidates.push({ source: "PLUGIN_DATA", value: env.PLUGIN_DATA.trim() });
  }
  if (env.ANTIGRAVITY_EXECUTABLE_DATA_DIR?.trim()) {
    candidates.push({
      source: "ANTIGRAVITY_EXECUTABLE_DATA_DIR",
      value: env.ANTIGRAVITY_EXECUTABLE_DATA_DIR.trim(),
    });
  }
  candidates.push({
    source: "tmpdir",
    value: path.join(os.tmpdir(), `code-factory-state-${getCurrentUid()}`),
  });

  const warnings: string[] = [];
  for (const cand of candidates) {
    const check = validatePrivateDir(cand.value);
    if (check.ok) {
      return {
        path: check.path,
        source: cand.source,
        safe: true,
        warning: warnings.length > 0 ? warnings.join("; ") : undefined,
      };
    }
    warnings.push(`${cand.source} rejected (${check.reason})`);
  }

  const fallback = path.join(os.tmpdir(), `code-factory-safe-${getCurrentUid()}-${process.pid}`);
  return {
    path: fallback,
    source: "tmpdir",
    safe: false,
    warning: warnings.join("; "),
  };
}

/**
 * Validates and canonically resolves a workspace root directory.
 * Rejects symlinks, non-existent paths, non-directories, and filesystem root `/`.
 */
export function validateWorkspaceRoot(candidate?: string): string {
  const raw = candidate?.trim() ? candidate.trim() : process.cwd();
  if (raw.includes("\x00")) {
    throw new WorkspaceGuardError("INVALID_PATH", "Workspace path contains null byte.");
  }

  const resolved = path.resolve(raw);
  if (path.parse(resolved).root === resolved) {
    throw new WorkspaceGuardError("ROOT_FORBIDDEN", "Refusing filesystem root as workspace.");
  }

  let lst: fs.Stats;
  try {
    lst = fs.lstatSync(resolved);
  } catch {
    throw new WorkspaceGuardError("NOT_FOUND", `Workspace directory does not exist: ${raw}`);
  }

  if (lst.isSymbolicLink()) {
    throw new WorkspaceGuardError("SYMLINK_REJECTED", `Refusing symlinked workspace root: ${raw}`);
  }
  if (!lst.isDirectory()) {
    throw new WorkspaceGuardError("NOT_DIRECTORY", `Workspace path is not a directory: ${raw}`);
  }

  const canonical = fs.realpathSync(resolved);
  if (path.parse(canonical).root === canonical) {
    throw new WorkspaceGuardError("ROOT_FORBIDDEN", "Refusing filesystem root as workspace.");
  }
  return canonical;
}

/**
 * Blocks `.git/` internals and `.env*` secret files at any path segment.
 */
export function isBlockedSensitiveSegment(segment: string): boolean {
  const lower = segment.toLowerCase();
  if (lower === ".git") return true;
  if (lower === ".env" || lower.startsWith(".env.")) return true;
  return false;
}

export interface SafeResolvedPath {
  absolutePath: string;
  relativePath: string;
  exists: boolean;
  fileUri: string;
}

/**
 * Resolves `relativeOrTargetPath` strictly inside `workspaceRoot`.
 * Enforces:
 *  - No null bytes
 *  - No `..` traversal
 *  - No `.git/` or `.env*` segments
 *  - No symlink at any intermediate directory or leaf file (`lstatSync` walk)
 *  - Canonical `realpathSync` containment within `workspaceRoot`
 */
export function resolveSafeWorkspacePath(
  workspaceRoot: string,
  targetInput: string,
  options: { requireExists?: boolean; requireFile?: boolean } = {},
): SafeResolvedPath {
  const canonicalRoot = validateWorkspaceRoot(workspaceRoot);
  if (typeof targetInput !== "string" || !targetInput.trim()) {
    throw new WorkspaceGuardError("EMPTY_PATH", "Target path must be a non-empty string.");
  }
  if (targetInput.includes("\x00")) {
    throw new WorkspaceGuardError("INVALID_PATH", "Target path contains null byte.");
  }

  // Normalize separators to POSIX for traversal/segment inspection
  const cleanedInput = targetInput.trim().replace(/\\/g, "/");
  if (/^[a-zA-Z]:/.test(cleanedInput)) {
    throw new WorkspaceGuardError("ABSOLUTE_PATH_REJECTED", "Drive-qualified paths are forbidden.");
  }

  let relativePosix: string;
  if (cleanedInput.startsWith("/")) {
    // Only allow if caller passed an already-canonical path inside canonicalRoot
    const rel = path.relative(canonicalRoot, path.resolve(cleanedInput)).replace(/\\/g, "/");
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new WorkspaceGuardError("PATH_OUTSIDE_ROOT", "Path escapes workspace root.");
    }
    relativePosix = rel;
  } else {
    relativePosix = cleanedInput;
  }

  const rawSegments = relativePosix.split("/");
  const safeSegments: string[] = [];
  for (const seg of rawSegments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      throw new WorkspaceGuardError("TRAVERSAL_REJECTED", "Path traversal ('..') is forbidden.");
    }
    if (isBlockedSensitiveSegment(seg)) {
      throw new WorkspaceGuardError(
        "SENSITIVE_PATH_REJECTED",
        `Access to sensitive path segment '${seg}' is forbidden.`,
      );
    }
    safeSegments.push(seg);
  }

  if (safeSegments.length === 0) {
    throw new WorkspaceGuardError("EMPTY_PATH", "Target path resolves to workspace root.");
  }

  // Walk every segment with lstatSync to reject any symlink component before following it.
  let current = canonicalRoot;
  let exists = true;
  let leafStats: fs.Stats | null = null;
  for (let i = 0; i < safeSegments.length; i += 1) {
    const seg = safeSegments[i]!;
    current = path.join(current, seg);
    try {
      const st = fs.lstatSync(current);
      if (st.isSymbolicLink()) {
        throw new WorkspaceGuardError(
          "SYMLINK_REJECTED",
          `Refusing to traverse or read symlink: ${safeSegments.slice(0, i + 1).join("/")}`,
        );
      }
      if (i < safeSegments.length - 1 && !st.isDirectory()) {
        throw new WorkspaceGuardError("NOT_DIRECTORY", "Intermediate path component is not a directory.");
      }
      if (i === safeSegments.length - 1) {
        leafStats = st;
      }
    } catch (err) {
      if (err instanceof WorkspaceGuardError) throw err;
      const code = (err as { code?: string }).code;
      if (code === "ENOENT") {
        exists = false;
        // Finish assembling remaining segments without calling lstat on non-existent children
        for (let j = i + 1; j < safeSegments.length; j += 1) {
          current = path.join(current, safeSegments[j]!);
        }
        break;
      }
      throw new WorkspaceGuardError("STAT_FAILED", `Unable to inspect path: ${safeSegments.join("/")}`);
    }
  }

  if (options.requireExists && !exists) {
    throw new WorkspaceGuardError("NOT_FOUND", `File does not exist: ${safeSegments.join("/")}`);
  }
  if (options.requireFile && leafStats && !leafStats.isFile()) {
    throw new WorkspaceGuardError("NOT_FILE", `Target is not a regular file: ${safeSegments.join("/")}`);
  }

  // Verify final canonical containment
  const finalAbsolute = exists ? fs.realpathSync(current) : path.resolve(current);
  const rootPrefix = canonicalRoot.endsWith(path.sep) ? canonicalRoot : `${canonicalRoot}${path.sep}`;
  if (!finalAbsolute.startsWith(rootPrefix)) {
    throw new WorkspaceGuardError("PATH_OUTSIDE_ROOT", "Resolved target escapes workspace root.");
  }

  return {
    absolutePath: finalAbsolute,
    relativePath: safeSegments.join("/"),
    exists,
    fileUri: pathToFileURL(finalAbsolute).href,
  };
}

export function isWithinRoot(root: string, targetPath: string): boolean {
  try {
    resolveSafeWorkspacePath(root, targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates optional dev override env var `CF_MISSION_CONTROL_HTML`:
 * ONLY accepted if it resolves inside `pluginRoot`, has no symlink segments,
 * ends with `.html`, is a regular file, and is strictly under 10 MiB.
 */
export function validateDevHtmlOverride(overridePath: string | undefined, pluginRoot: string): string | null {
  const raw = overridePath?.trim();
  if (!raw) return null;
  try {
    const resolved = resolveSafeWorkspacePath(pluginRoot, raw, {
      requireExists: true,
      requireFile: true,
    });
    if (!resolved.relativePath.toLowerCase().endsWith(".html")) {
      return null;
    }
    const st = fs.statSync(resolved.absolutePath);
    if (st.size <= 0 || st.size >= MAX_UI_HTML_BYTES) {
      return null;
    }
    return resolved.absolutePath;
  } catch {
    return null;
  }
}
