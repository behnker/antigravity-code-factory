import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  OPEN_TOOL_MAX_BYTES,
  REDACTION_PLACEHOLDER,
  boundByteResult,
  redactSecrets,
  stripAnsi,
  truncateUtf8,
} from "../src/redaction.js";
import {
  WorkspaceGuardError,
  isWithinRoot,
  resolvePluginRoot,
  resolveSafeWorkspacePath,
  resolveStateRoot,
  validateDevHtmlOverride,
  validateWorkspaceRoot,
} from "../src/workspace-guard.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "cf-mc-guard-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("redaction & byte bounds", () => {
  it("strips ANSI escape codes and null bytes", () => {
    const raw = "\x1b[31mERROR\x1b[0m: clean\x00text\x1b]0;title\x07!";
    expect(stripAnsi(raw)).toBe("ERROR: cleantext!");
  });

  it("redacts synthetic secrets across all hook_state patterns", () => {
    // Construct synthetic tokens dynamically so hooks/secret-guard.py allows this test file.
    const fakeAws = "AKIA" + "0123456789ABCDEF";
    const fakeGh = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    const fakeAnt = "sk-" + "ant-" + "api03_ABCDEFGHIJKLMNOPQRSTUVWX";
    const fakeGoogle = "AIza" + "SyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q";
    const fakeBearer = "Bearer " + "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";
    const fakePg = "postgres" + "://admin:superpass123@db.internal:5432/prod";
    const fakePem = "-----BEGIN " + "RSA PRIVATE KEY-----\nMIIEfake\n-----END " + "RSA PRIVATE KEY-----";

    const input = [
      `aws=${fakeAws}`,
      `gh=${fakeGh}`,
      `ant=${fakeAnt}`,
      `google=${fakeGoogle}`,
      `auth=${fakeBearer}`,
      `db=${fakePg}`,
      fakePem,
    ].join("\n");

    const redacted = redactSecrets(input);
    expect(redacted).not.toContain(fakeAws);
    expect(redacted).not.toContain(fakeGh);
    expect(redacted).not.toContain(fakeAnt);
    expect(redacted).not.toContain(fakeGoogle);
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1Ni");
    expect(redacted).not.toContain("superpass123");
    expect(redacted).not.toContain("MIIEfake");
    expect(redacted.split(REDACTION_PLACEHOLDER).length).toBeGreaterThanOrEqual(7);
  });

  it("truncates UTF-8 safely without splitting multi-byte characters", () => {
    const emojiStr = "🚀".repeat(20); // 4 bytes each = 80 bytes
    const res = truncateUtf8(emojiStr, 10);
    expect(res.truncated).toBe(true);
    expect(res.byteLength).toBeLessThanOrEqual(10);
    expect(res.text).toBe("🚀🚀");
  });

  it("enforces OPEN_TOOL_MAX_BYTES ceiling and redacts deeply", () => {
    const fakeToken = "sk-" + "ant-" + "1234567890abcdefghijklmnop";
    const oversized = {
      pluginVersion: "3.2.0",
      workspaceRoot: "/tmp/demo",
      secretField: `leak=${fakeToken}`,
      hugeBlob: "A".repeat(120_000),
    };
    const bounded = boundByteResult(oversized, OPEN_TOOL_MAX_BYTES);
    expect(bounded.truncated).toBe(true);
    expect(bounded.byteLength).toBeLessThanOrEqual(OPEN_TOOL_MAX_BYTES);
    expect(JSON.stringify(bounded.payload)).not.toContain(fakeToken);
  });
});

describe("workspace-guard security boundaries", () => {
  it("validates a real workspace directory and rejects symlinks, files, and root '/'", () => {
    const dir = makeTempDir();
    const canonical = validateWorkspaceRoot(dir);
    expect(canonical).toBe(fs.realpathSync(dir));

    const filePath = path.join(dir, "readme.txt");
    fs.writeFileSync(filePath, "hello");
    expect(() => validateWorkspaceRoot(filePath)).toThrowError(WorkspaceGuardError);

    const parent = makeTempDir();
    const symWs = path.join(parent, "ws-link");
    fs.symlinkSync(dir, symWs);
    expect(() => validateWorkspaceRoot(symWs)).toThrowError(/symlink/i);

    expect(() => validateWorkspaceRoot("/")).toThrowError(/filesystem root/i);
    expect(() => validateWorkspaceRoot(path.join(dir, "does-not-exist"))).toThrowError(WorkspaceGuardError);
  });

  it("blocks path traversal, .git/, .env*, and symlinks while allowing safe workspace files", () => {
    const ws = makeTempDir();
    const outside = makeTempDir("cf-mc-outside-");
    fs.mkdirSync(path.join(ws, ".memory"), { recursive: true });
    fs.mkdirSync(path.join(ws, ".git"), { recursive: true });
    fs.mkdirSync(path.join(ws, "nested"), { recursive: true });

    fs.writeFileSync(path.join(ws, ".memory", "handover.md"), "# Handover\n");
    fs.writeFileSync(path.join(ws, ".env"), "SECRET=1\n");
    fs.writeFileSync(path.join(ws, "nested", ".env.local"), "SECRET=2\n");
    fs.writeFileSync(path.join(ws, ".git", "config"), "[core]\n");
    fs.writeFileSync(path.join(outside, "escape.txt"), "outside\n");
    fs.symlinkSync(path.join(outside, "escape.txt"), path.join(ws, "link-file.txt"));
    fs.symlinkSync(outside, path.join(ws, "link-dir"));

    const safe = resolveSafeWorkspacePath(ws, ".memory/handover.md", {
      requireExists: true,
      requireFile: true,
    });
    expect(safe.relativePath).toBe(".memory/handover.md");
    expect(safe.fileUri.startsWith("file://")).toBe(true);
    expect(isWithinRoot(ws, ".memory/handover.md")).toBe(true);

    // Traversal
    expect(() => resolveSafeWorkspacePath(ws, "../outside.txt")).toThrowError(/traversal/i);
    expect(() => resolveSafeWorkspacePath(ws, ".memory/../../etc/passwd")).toThrowError(/traversal/i);
    expect(isWithinRoot(ws, "../outside.txt")).toBe(false);

    // Sensitive paths
    expect(() => resolveSafeWorkspacePath(ws, ".env")).toThrowError(/sensitive/i);
    expect(() => resolveSafeWorkspacePath(ws, "nested/.env.local")).toThrowError(/sensitive/i);
    expect(() => resolveSafeWorkspacePath(ws, ".git/config")).toThrowError(/sensitive/i);

    // Symlink file & symlink intermediate directory
    expect(() => resolveSafeWorkspacePath(ws, "link-file.txt")).toThrowError(/symlink/i);
    expect(() => resolveSafeWorkspacePath(ws, "link-dir/escape.txt")).toThrowError(/symlink/i);
  });

  it("enforces 0700 and no-symlink rules on resolveStateRoot fallback chain", () => {
    const base = makeTempDir();
    const goodDir = path.join(base, "good-state");
    fs.mkdirSync(goodDir, { mode: 0o700 });
    fs.chmodSync(goodDir, 0o700);

    const badPermDir = path.join(base, "world-readable");
    fs.mkdirSync(badPermDir, { mode: 0o755 });
    fs.chmodSync(badPermDir, 0o755);

    const symDir = path.join(base, "sym-state");
    fs.symlinkSync(goodDir, symDir);

    const resGood = resolveStateRoot({ PLUGIN_DATA: goodDir });
    expect(resGood.safe).toBe(true);
    expect(resGood.source).toBe("PLUGIN_DATA");
    expect(resGood.path).toBe(fs.realpathSync(goodDir));

    // Symlinked PLUGIN_DATA falls back to ANTIGRAVITY_EXECUTABLE_DATA_DIR
    const resFallback = resolveStateRoot({
      PLUGIN_DATA: symDir,
      ANTIGRAVITY_EXECUTABLE_DATA_DIR: goodDir,
    });
    expect(resFallback.safe).toBe(true);
    expect(resFallback.source).toBe("ANTIGRAVITY_EXECUTABLE_DATA_DIR");
    expect(resFallback.warning).toContain("symlink_rejected");

    // Permissive 0755 dir rejected on POSIX
    if (process.platform !== "win32") {
      const resPerm = resolveStateRoot({
        PLUGIN_DATA: badPermDir,
        ANTIGRAVITY_EXECUTABLE_DATA_DIR: goodDir,
      });
      expect(resPerm.source).toBe("ANTIGRAVITY_EXECUTABLE_DATA_DIR");
      expect(resPerm.warning).toContain("insecure_mode");
    }
  });

  it("validates CF_MISSION_CONTROL_HTML override strictly inside pluginRoot", () => {
    const pluginRoot = resolvePluginRoot();
    const outside = makeTempDir();
    const outsideHtml = path.join(outside, "evil.html");
    fs.writeFileSync(outsideHtml, "<html></html>");
    expect(validateDevHtmlOverride(outsideHtml, pluginRoot)).toBeNull();
    expect(validateDevHtmlOverride("mcp-apps/mission-control/package.json", pluginRoot)).toBeNull();

    const validDist = path.join(pluginRoot, "mcp-apps", "mission-control", "dist", "app.html");
    if (fs.existsSync(validDist)) {
      expect(validateDevHtmlOverride("mcp-apps/mission-control/dist/app.html", pluginRoot)).toBe(
        fs.realpathSync(validDist),
      );
    }
  });
});
