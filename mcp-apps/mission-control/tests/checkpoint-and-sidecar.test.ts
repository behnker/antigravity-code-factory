import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CheckpointBridge,
  CheckpointBridgeError,
  ConfirmationTokenStore,
  MAX_DIFF_BYTES,
  type PythonRunner,
} from "../src/checkpoint-bridge.js";
import { SidecarBridge, readBoundedAuditEvents } from "../src/sidecar-bridge.js";
import { resolvePluginRoot } from "../src/workspace-guard.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "cf-mc-bridge-"): string {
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

describe("ConfirmationTokenStore (deterministic clock)", () => {
  it("enforces single-use, 120s TTL expiry, and strict (workspace, sha, id) binding", () => {
    let now = 1_700_000_000_000;
    const store = new ConfirmationTokenStore({ nowMs: () => now, ttlMs: 120_000 });
    const binding = {
      workspaceRoot: "/tmp/ws-a",
      targetSha: "1234567890abcdef1234567890abcdef12345678",
      checkpointId: "chk-001",
    };

    const issued = store.issue(binding);
    expect(issued.ttlSeconds).toBe(120);

    // Wrong workspace fails without consuming token
    expect(store.consume(issued.token, { ...binding, workspaceRoot: "/tmp/ws-b" })).toEqual({
      valid: false,
      reason: "token_binding_mismatch",
    });

    // Wrong targetSha fails
    expect(
      store.consume(issued.token, {
        ...binding,
        targetSha: "abcdef1234567890abcdef1234567890abcdef12",
      }),
    ).toEqual({
      valid: false,
      reason: "token_binding_mismatch",
    });

    // Valid consume succeeds ONCE
    expect(store.consume(issued.token, binding)).toEqual({ valid: true });

    // Replay immediately fails
    expect(store.consume(issued.token, binding)).toEqual({
      valid: false,
      reason: "unknown_or_already_used_token",
    });

    // Expiry enforcement
    const issued2 = store.issue(binding);
    now += 120_001;
    expect(store.consume(issued2.token, binding)).toEqual({
      valid: false,
      reason: "unknown_or_already_used_token",
    });
  });
});

describe("CheckpointBridge two-phase gate & redaction", () => {
  it("fails closed on apply without valid token and never spawns --apply", async () => {
    const ws = makeTempDir();
    const calls: string[][] = [];
    const sha = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";

    const mockRunner: PythonRunner = async (_script, args) => {
      calls.push([...args]);
      if (args.includes("--dry-run")) {
        return {
          exitCode: 0,
          stderr: "",
          timedOut: false,
          stdout: JSON.stringify({
            ok: true,
            command: "restore",
            mode: "dry-run",
            applied: false,
            targetSha: sha,
            checkpointId: "chk-turn-1",
            wouldRestoreFiles: ["src/index.ts"],
            untouchedFiles: ["notes.tmp"],
          }),
        };
      }
      if (args.includes("--apply")) {
        return {
          exitCode: 0,
          stderr: "",
          timedOut: false,
          stdout: JSON.stringify({
            ok: true,
            command: "restore",
            mode: "apply",
            applied: true,
            targetSha: sha,
            checkpointId: "chk-turn-1",
            safetyCheckpointId: "chk-safety-9999",
            safetySnapshotSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            safetySnapshotType: "stash-create",
            restoredFiles: ["src/index.ts"],
            untouchedFiles: ["notes.tmp"],
          }),
        };
      }
      throw new Error(`Unexpected args: ${args.join(" ")}`);
    };

    const bridge = new CheckpointBridge({
      pluginRoot: resolvePluginRoot(),
      runner: mockRunner,
    });

    // Missing token fails closed BEFORE spawning anything
    await expect(
      bridge.restoreCheckpoint({ workspaceRoot: ws, id: "chk-turn-1", apply: true }),
    ).rejects.toThrowError(CheckpointBridgeError);
    expect(calls.length).toBe(0);

    // Forged token fails closed without invoking --apply
    await expect(
      bridge.restoreCheckpoint({
        workspaceRoot: ws,
        id: "chk-turn-1",
        apply: true,
        confirmationToken: "forged-token",
      }),
    ).rejects.toThrowError(/Restore --apply rejected/i);
    expect(calls.some((c) => c.includes("--apply"))).toBe(false);

    // Phase 1 dry-run issues single-use token
    const dry = await bridge.restoreCheckpoint({ workspaceRoot: ws, id: "chk-turn-1", apply: false });
    expect(dry.applied).toBe(false);
    if (dry.applied) throw new Error("expected dry-run");
    expect(dry.confirmationToken.length).toBeGreaterThan(16);

    // Phase 2 apply with valid token succeeds
    const applied = await bridge.restoreCheckpoint({
      workspaceRoot: ws,
      id: "chk-turn-1",
      apply: true,
      confirmationToken: dry.confirmationToken,
    });
    expect(applied.applied).toBe(true);
    if (!applied.applied) throw new Error("expected apply");
    expect(applied.safetyCheckpointId).toBe("chk-safety-9999");

    // Replaying same token fails closed
    await expect(
      bridge.restoreCheckpoint({
        workspaceRoot: ws,
        id: "chk-turn-1",
        apply: true,
        confirmationToken: dry.confirmationToken,
      }),
    ).rejects.toThrowError(/unknown_or_already_used_token/i);
  });

  it("fails closed if dry-run returns an invalid or flag-like checkpointId", async () => {
    const ws = makeTempDir();
    const sha = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
    const mockRunner: PythonRunner = async () => ({
      exitCode: 0,
      stderr: "",
      timedOut: false,
      stdout: JSON.stringify({
        ok: true,
        command: "restore",
        mode: "dry-run",
        applied: false,
        targetSha: sha,
        checkpointId: "--exec=evil",
        wouldRestoreFiles: ["src/index.ts"],
        untouchedFiles: [],
      }),
    });

    const bridge = new CheckpointBridge({
      pluginRoot: resolvePluginRoot(),
      runner: mockRunner,
    });

    await expect(
      bridge.restoreCheckpoint({ workspaceRoot: ws, sha, apply: false }),
    ).rejects.toThrowError(/Invalid checkpoint ID/i);
  });

  it("redacts secrets in checkpoint diff and caps diffs at 512 KiB", async () => {
    const ws = makeTempDir();
    const fakeSecret = "ghp_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";
    const bigDiff = `+const token = "${fakeSecret}";\n` + "+x".repeat(MAX_DIFF_BYTES + 20_000);

    const mockRunner: PythonRunner = async () => ({
      exitCode: 0,
      stderr: "",
      timedOut: false,
      stdout: JSON.stringify({
        ok: true,
        command: "diff",
        sha: "abcdef1234567",
        checkpointId: "chk-1",
        stat: false,
        hasChanges: true,
        diff: bigDiff,
      }),
    });

    const bridge = new CheckpointBridge({ pluginRoot: resolvePluginRoot(), runner: mockRunner });
    const diff = await bridge.diffCheckpoint({ workspaceRoot: ws, id: "chk-1" });
    expect(diff.truncated).toBe(true);
    expect(diff.byteLength).toBeLessThanOrEqual(MAX_DIFF_BYTES);
    expect(diff.diff).not.toContain(fakeSecret);
    expect(diff.diff).toContain("[REDACTED_SECRET]");
  });

  it("executes real skills/cf-rewind/scripts/rewind.py dry-run -> apply safely in a temp git repo", async () => {
    const repo = makeTempDir("cf-mc-git-");
    const stateDir = path.join(makeTempDir("cf-mc-state-"), "data");
    fs.mkdirSync(stateDir, { mode: 0o700 });
    fs.chmodSync(stateDir, 0o700);

    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Code Factory Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Code Factory Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };

    execFileSync("git", ["init", "-b", "main"], { cwd: repo, env: gitEnv });
    fs.writeFileSync(path.join(repo, "app.txt"), "version-1\n");
    execFileSync("git", ["add", "app.txt"], { cwd: repo, env: gitEnv });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: repo, env: gitEnv });
    const initialSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repo,
      env: gitEnv,
      encoding: "utf8",
    }).trim();

    // Mutate tracked file + add untracked file
    fs.writeFileSync(path.join(repo, "app.txt"), "version-2-broken\n");
    fs.writeFileSync(path.join(repo, "untracked-keep.txt"), "keep-me\n");

    const bridge = new CheckpointBridge({
      pluginRoot: resolvePluginRoot(),
      env: { ...process.env, PLUGIN_DATA: stateDir, CF_DISABLE_SIDECAR: "1" },
    });

    const dry = await bridge.restoreCheckpoint({ workspaceRoot: repo, sha: initialSha, apply: false });
    expect(dry.applied).toBe(false);
    if (dry.applied) throw new Error("expected dry-run");
    expect(dry.wouldRestoreFiles).toContain("app.txt");
    expect(dry.untouchedFiles).toContain("untracked-keep.txt");
    // Tracked file still untouched after dry-run
    expect(fs.readFileSync(path.join(repo, "app.txt"), "utf8")).toBe("version-2-broken\n");

    const applied = await bridge.restoreCheckpoint({
      workspaceRoot: repo,
      sha: initialSha,
      apply: true,
      confirmationToken: dry.confirmationToken,
    });
    expect(applied.applied).toBe(true);
    if (!applied.applied) throw new Error("expected apply");
    expect(applied.safetyCheckpointId.startsWith("chk-safety-")).toBe(true);
    expect(fs.readFileSync(path.join(repo, "app.txt"), "utf8")).toBe("version-1\n");
    // Untracked file MUST remain intact!
    expect(fs.readFileSync(path.join(repo, "untracked-keep.txt"), "utf8")).toBe("keep-me\n");
  });
});

describe("SidecarBridge audit feed & auto-memory distillation", () => {
  it("reads newest-first redacted audit events, paginates, and rejects symlinks", () => {
    const stateDir = path.join(makeTempDir("cf-mc-sc-"), "state");
    fs.mkdirSync(stateDir, { mode: 0o700 });
    fs.chmodSync(stateDir, 0o700);

    const fakeKey = "sk-" + "ant-" + "99887766554433221100aabbcc";
    const lines = [
      JSON.stringify({
        timestamp: 1000,
        eventType: "hook_event",
        eventName: "session_start",
        conversationId: "conv-1",
        hook: "session-start",
        status: "ok",
        summary: "Started session",
      }),
      JSON.stringify({
        timestamp: 2000,
        eventType: "hook_event",
        eventName: "verification_passed",
        conversationId: "conv-1",
        hook: "post-tool",
        status: "ok",
        summary: `Verified with leaked token=${fakeKey}`,
      }),
    ].join("\n");
    fs.writeFileSync(path.join(stateDir, "telemetry-audit.jsonl"), `${lines}\n`, { mode: 0o600 });

    const page = readBoundedAuditEvents(stateDir, { limit: 10, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.events[0]?.eventName).toBe("verification_passed");
    expect(page.events[0]?.summary).not.toContain(fakeKey);
    expect(page.events[0]?.summary).toContain("[REDACTED_SECRET]");

    const filtered = readBoundedAuditEvents(stateDir, { eventName: "session_start" });
    expect(filtered.total).toBe(1);
    expect(filtered.events[0]?.eventName).toBe("session_start");

    // Symlinked telemetry-audit.jsonl must be ignored (0 events)
    const symState = path.join(makeTempDir("cf-mc-symsc-"), "state");
    fs.mkdirSync(symState, { mode: 0o700 });
    fs.symlinkSync(
      path.join(stateDir, "telemetry-audit.jsonl"),
      path.join(symState, "telemetry-audit.jsonl"),
    );
    expect(readBoundedAuditEvents(symState).events).toEqual([]);
  });

  it("queries real sidecar.py status and distills redacted note into .memory/auto-memory.md", async () => {
    const ws = makeTempDir("cf-mc-distill-");
    fs.mkdirSync(path.join(ws, ".memory"), { recursive: true });
    const stateDir = path.join(makeTempDir("cf-mc-scdata-"), "data");
    fs.mkdirSync(stateDir, { mode: 0o700 });
    fs.chmodSync(stateDir, 0o700);

    const bridge = new SidecarBridge({
      pluginRoot: resolvePluginRoot(),
      env: { ...process.env, PLUGIN_DATA: stateDir },
    });

    const status = await bridge.getStatus({ workspaceRoot: ws });
    expect(status.ok).toBe(true);
    expect(status.running).toBe(false);
    expect(status.autoMemory.withinBudget).toBe(true);

    const fakeKey = "AIza" + "SyB1C2D3E4F5G6H7I8J9K0L1M2N3O4P5Q6R";
    const distilled = await bridge.distillNote({
      workspaceRoot: ws,
      note: `Always verify MCP CSP without leaking ${fakeKey}`,
    });
    expect(distilled.ok).toBe(true);
    expect(distilled.autoMemory.exists).toBe(true);
    const saved = fs.readFileSync(path.join(ws, ".memory", "auto-memory.md"), "utf8");
    expect(saved).not.toContain(fakeKey);
    expect(saved).toContain("[REDACTED_SECRET]");
  });
});
