import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  MWG_INTEGRITY,
  MWG_PACKAGE,
  MWG_VERSION,
  MwgAdapterError,
  assertNodeVersion,
  buildChildEnv,
  confinePath,
  isDirectExecution,
  normalizeLegacyScan,
  parseArgs,
  resolveHome,
  runLegacyScan,
  runRetrieve,
  runSearch,
  runSetup,
  upstreamPaths,
  verifyInstall,
} from "./mwg-adapter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADAPTER_PATH = path.join(__dirname, "mwg-adapter.mjs");

function createFakeCache(root, overrides = {}) {
  const paths = upstreamPaths(root);
  fs.mkdirSync(path.dirname(paths.cli), { recursive: true });
  fs.writeFileSync(paths.cli, "// fake cli\n", "utf8");
  fs.writeFileSync(
    paths.pkgJson,
    JSON.stringify({ name: MWG_PACKAGE, version: overrides.pkgVersion ?? MWG_VERSION }),
    "utf8"
  );
  const packages = overrides.packages ?? {
    "": { name: "cf-mwg-pin", dependencies: { [MWG_PACKAGE]: MWG_VERSION } },
    [`node_modules/${MWG_PACKAGE}`]: {
      version: overrides.lockVersion ?? MWG_VERSION,
      integrity: overrides.integrity ?? MWG_INTEGRITY,
      license: overrides.license ?? "Apache-2.0",
    },
  };
  fs.writeFileSync(paths.lock, JSON.stringify({ lockfileVersion: 3, packages }), "utf8");
  return paths;
}

test("parseArgs validates subcommands, flags, queries, ids, and scan modes", () => {
  assert.deepEqual(parseArgs(["--help"]), { help: true });
  assert.throws(() => parseArgs([]), (e) => e.code === "INVALID_ARGS");
  assert.throws(() => parseArgs(["bogus"]), (e) => e.code === "INVALID_ARGS");
  assert.throws(() => parseArgs(["search"]), (e) => e.code === "INVALID_ARGS");
  assert.throws(() => parseArgs(["search", "--query", "x"]), (e) => e.code === "INVALID_ARGS");
  assert.throws(() => parseArgs(["retrieve", "--ids", "../etc"]), (e) => e.code === "INVALID_ARGS");
  assert.throws(
    () => parseArgs(["legacy-scan", "--target", "src", "--mode", "bad"]),
    (e) => e.code === "INVALID_ARGS"
  );
  assert.throws(
    () => parseArgs(["legacy-scan", "--target", "src", "--unknown"]),
    (e) => e.code === "INVALID_ARGS"
  );

  const s = parseArgs(["search", "--query", " light dismiss dialog ", "--json"]);
  assert.equal(s.command, "search");
  assert.equal(s.query, "light dismiss dialog");

  const r = parseArgs(["retrieve", "--ids", "dialog,light-dismiss-a-dialog"]);
  assert.equal(r.ids, "dialog,light-dismiss-a-dialog");

  const l = parseArgs(["legacy-scan", "--target", "academy/src", "--mode", "strict", "--json"]);
  assert.equal(l.target, "academy/src");
  assert.equal(l.mode, "strict");
});

test("resolveHome honors CF_MWG_HOME, XDG_CACHE_HOME, and default cache path", () => {
  assert.equal(resolveHome({ CF_MWG_HOME: "/tmp/custom-mwg" }), path.resolve("/tmp/custom-mwg"));
  assert.equal(
    resolveHome({ XDG_CACHE_HOME: "/tmp/xdg" }),
    path.join(path.resolve("/tmp/xdg"), "code-factory", "mwg", MWG_VERSION)
  );
});

test("assertNodeVersion rejects Node < 22 and accepts >= 22", () => {
  assert.throws(() => assertNodeVersion("20.11.0"), (e) => e.code === "MWG_NODE_VERSION_TOO_OLD");
  assert.doesNotThrow(() => assertNodeVersion("22.0.0"));
  assert.doesNotThrow(() => assertNodeVersion("26.3.0"));
});

test("verifyInstall fails closed on missing cache, tampered integrity, or unexpected third-party deps", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mwg-verify-"));
  try {
    const missing = path.join(tmp, "missing");
    assert.throws(() => verifyInstall(missing), (e) => e.code === "MWG_NOT_INSTALLED" && e.exitCode === 2);

    const badIntegrity = path.join(tmp, "bad-integrity");
    createFakeCache(badIntegrity, { integrity: "sha512-tampered==" });
    assert.throws(() => verifyInstall(badIntegrity), (e) => e.code === "MWG_INTEGRITY_MISMATCH");

    const badVersion = path.join(tmp, "bad-version");
    createFakeCache(badVersion, { pkgVersion: "1.0.3" });
    assert.throws(() => verifyInstall(badVersion), (e) => e.code === "MWG_INTEGRITY_MISMATCH");

    const extraDep = path.join(tmp, "extra-dep");
    createFakeCache(extraDep, {
      packages: {
        "": { name: "cf-mwg-pin" },
        [`node_modules/${MWG_PACKAGE}`]: { version: MWG_VERSION, integrity: MWG_INTEGRITY },
        "node_modules/evil-dep": { version: "1.0.0", integrity: "sha512-x==" },
      },
    });
    assert.throws(() => verifyInstall(extraDep), (e) => e.code === "MWG_INTEGRITY_MISMATCH");

    const clean = path.join(tmp, "clean");
    createFakeCache(clean);
    assert.ok(verifyInstall(clean).cli.endsWith("modern-web.mjs"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("confinePath prevents parent-directory and symlink traversal outside cwd", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mwg-confine-"));
  const ws = path.join(tmp, "ws");
  const outside = path.join(tmp, "outside");
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "secret.txt"), "nope", "utf8");
  fs.symlinkSync(outside, path.join(ws, "escape-link"));

  try {
    assert.equal(confinePath("src", { cwd: ws }), fs.realpathSync(path.join(ws, "src")));
    assert.throws(
      () => confinePath("../outside", { cwd: ws }),
      (e) => e.code === "PATH_OUTSIDE_WORKSPACE" && e.exitCode === 2
    );
    assert.throws(
      () => confinePath("escape-link", { cwd: ws }),
      (e) => e.code === "PATH_OUTSIDE_WORKSPACE" && e.exitCode === 2
    );
    assert.throws(() => confinePath("does-not-exist", { cwd: ws }), (e) => e.code === "INVALID_ARGS");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildChildEnv forces DISABLE_TELEMETRY=1 and removes DEBUG_MWG_TELEMETRY", () => {
  const childEnv = buildChildEnv({ PATH: "/usr/bin", DISABLE_TELEMETRY: "0", DEBUG_MWG_TELEMETRY: "1" });
  assert.equal(childEnv.DISABLE_TELEMETRY, "1");
  assert.equal(childEnv.DEBUG_MWG_TELEMETRY, undefined);
});

test("runLegacyScan forces DISABLE_TELEMETRY=1 and normalizes warn vs strict results", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mwg-scan-"));
  const home = path.join(tmp, "cache");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  createFakeCache(home);

  const sampleUpstream = {
    targets: [path.join(ws, "src")],
    totalFindings: 2,
    activeRuleCount: 52,
    activeGuideCount: 38,
    scannedFileCount: 12,
    guides: [
      {
        guideId: "js",
        count: 2,
        rules: [
          {
            ruleId: "js/copying-array-methods",
            summary: "Use toSorted()",
            verifierRubric: {
              keepWhen: ["Array copied via [...arr]"],
              dropWhen: ["Spread on NodeList or Set"],
            },
            count: 2,
            findings: [
              {
                file: "a.ts",
                line: 10,
                message: "Use arr.toSorted()",
                lineContent: "[...arr].sort()",
              },
            ],
          },
        ],
      },
    ],
  };

  let capturedEnv;
  const fakeExec = async (_cmd, _args, opts) => {
    capturedEnv = opts.env;
    return { code: 0, stdout: JSON.stringify(sampleUpstream), stderr: "" };
  };

  try {
    const warnReport = await runLegacyScan("src", {
      home,
      cwd: ws,
      mode: "warn",
      exec: fakeExec,
      env: { DISABLE_TELEMETRY: "0", DEBUG_MWG_TELEMETRY: "1" },
    });
    assert.equal(capturedEnv.DISABLE_TELEMETRY, "1");
    assert.equal(capturedEnv.DEBUG_MWG_TELEMETRY, undefined);
    assert.equal(warnReport.status, "WARN");
    assert.equal(warnReport.telemetryDisabled, true);
    assert.equal(warnReport.totalFindings, 2);
    assert.equal(warnReport.rules[0].verifierRubric.keepWhen[0], "Array copied via [...arr]");

    const strictReport = await runLegacyScan("src", {
      home,
      cwd: ws,
      mode: "strict",
      exec: fakeExec,
    });
    assert.equal(strictReport.status, "FAIL");

    const cleanReport = normalizeLegacyScan(
      { ...sampleUpstream, totalFindings: 0, guides: [] },
      { target: "src", mode: "strict" }
    );
    assert.equal(cleanReport.status, "PASS");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runSearch, runRetrieve, and runSetup enforce contracts and zero-telemetry execution", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mwg-cmds-"));
  const home = path.join(tmp, "cache");
  createFakeCache(home);

  try {
    const searchOut = await runSearch("light dismiss dialog", {
      home,
      exec: async (_c, args, opts) => {
        assert.deepEqual(args.slice(1), ["search", "light dismiss dialog"]);
        assert.equal(opts.env.DISABLE_TELEMETRY, "1");
        return { code: 0, stdout: JSON.stringify([{ id: "light-dismiss-a-dialog", description: "Close on backdrop" }]), stderr: "" };
      },
    });
    assert.equal(searchOut.results[0].id, "light-dismiss-a-dialog");

    const retOut = await runRetrieve("dialog,popover", {
      home,
      exec: async (_c, args) => {
        assert.deepEqual(args.slice(1), ["retrieve", "dialog,popover"]);
        return { code: 0, stdout: "# Dialog\nUse <dialog closedby=\"any\">", stderr: "" };
      },
    });
    assert.deepEqual(retOut.ids, ["dialog", "popover"]);

    const setupHome = path.join(tmp, "setup-home");
    const setupRes = await runSetup({
      home: setupHome,
      exec: async (cmd, args, opts) => {
        assert.match(cmd, /^npm/);
        assert.ok(args.includes("--ignore-scripts"));
        assert.equal(opts.env.DISABLE_TELEMETRY, "1");
        createFakeCache(setupHome);
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    assert.equal(setupRes.version, MWG_VERSION);
    assert.equal(setupRes.telemetryDisabled, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("CLI subprocess returns exit 2 MWG_NOT_INSTALLED when cache missing and supports symlinked entrypoint", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-mwg-cli-"));
  try {
    const missingHome = path.join(tmp, "no-cache");
    const res = spawnSync(
      process.execPath,
      [ADAPTER_PATH, "legacy-scan", "--target", ".", "--json"],
      {
        cwd: tmp,
        env: { ...process.env, CF_MWG_HOME: missingHome },
        encoding: "utf8",
      }
    );
    assert.equal(res.status, 2);
    const errObj = JSON.parse(res.stderr.trim());
    assert.equal(errObj.code, "MWG_NOT_INSTALLED");

    const linkPath = path.join(tmp, "mwg-link.mjs");
    fs.symlinkSync(ADAPTER_PATH, linkPath);
    assert.equal(isDirectExecution(linkPath), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test(
  "Integration (opt-in CF_MWG_INTEGRATION=1): pinned modern-web-guidance@1.0.4 legacy-scan runs offline with DISABLE_TELEMETRY=1",
  { skip: process.env.CF_MWG_INTEGRATION !== "1" },
  async () => {
    const repoRoot = path.resolve(__dirname, "../../..");
    const report = await runLegacyScan("academy/src", { cwd: repoRoot, mode: "warn" });
    assert.equal(report.telemetryDisabled, true);
    assert.equal(report.adapterVersion, MWG_VERSION);
    assert.ok(report.scannedFileCount > 0);
  }
);
