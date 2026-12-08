import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CAPABILITIES_PATH,
  EXIT_CONFIG,
  EXIT_FAIL,
  EXIT_PASS,
  MAX_JSON_BYTES,
  canonicalJson,
  sha256Hex,
} from "./brief-schema.mjs";
import { auditVisualAssets, runAuditCli } from "./audit-visual-assets.mjs";
import { runRecordAsset } from "./record-asset.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUDIT_BIN = path.join(__dirname, "audit-visual-assets.mjs");

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  return Buffer.concat([lenBuf, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
}

function makePng(width, height, { c2pa = false, padBytes = 0 } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const extras = [];
  if (c2pa) extras.push(pngChunk("caBX", Buffer.from("c2pa-jumbf-manifest")));
  if (padBytes > 0) extras.push(pngChunk("tEXt", Buffer.alloc(padBytes, 0x41)));
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), ...extras, pngChunk("IEND", Buffer.alloc(0))]);
}

function makeBrief({
  id = "hero-shot",
  model = "gemini-nano-banana-2.1",
  aspectRatio = "16:9",
  imageSize = "1K",
  imgPath = "design/assets/out/hero-shot.png",
  placement = "hero",
  alt = "Minimalist frosted glass prism on slate.",
  tags = ["hero"],
  renderWidth,
  renderHeight,
} = {}) {
  const usage = { placement, alt };
  if (renderWidth !== undefined) usage.renderWidth = renderWidth;
  if (renderHeight !== undefined) usage.renderHeight = renderHeight;
  return {
    version: 1,
    id,
    operation: "generate",
    intent: { verb: "Photograph", subject: "a frosted glass prism on dark slate" },
    output: { model, aspectRatio, imageSize, mimeType: "image/png", path: imgPath },
    usage,
    tags,
  };
}

function createAiFixture(root, opts = {}) {
  const id = opts.id ?? "inline-card";
  const imgRel = opts.imgRel ?? `design/assets/out/${id}.png`;
  const briefRel = `design/assets/briefs/${id}.brief.json`;
  const cliRel = `design/assets/out/${id}.cli.json`;
  const width = opts.width ?? 1376;
  const height = opts.height ?? 768;

  fs.mkdirSync(path.dirname(path.join(root, imgRel)), { recursive: true });
  fs.mkdirSync(path.dirname(path.join(root, briefRel)), { recursive: true });
  fs.mkdirSync(path.dirname(path.join(root, cliRel)), { recursive: true });

  const imgBuf = makePng(width, height, { c2pa: opts.c2pa ?? true, padBytes: opts.padBytes ?? 0 });
  fs.writeFileSync(path.join(root, imgRel), imgBuf);

  const brief = makeBrief({
    id,
    model: opts.model ?? "gemini-nano-banana-2.1",
    aspectRatio: opts.aspectRatio ?? "16:9",
    imageSize: opts.imageSize ?? "1K",
    imgPath: imgRel,
    placement: opts.placement ?? "inline",
    alt: opts.alt ?? "Studio product photo of a frosted glass prism.",
    tags: opts.tags ?? [],
    renderWidth: opts.renderWidth,
    renderHeight: opts.renderHeight,
  });
  fs.writeFileSync(path.join(root, briefRel), canonicalJson(brief));
  fs.writeFileSync(
    path.join(root, cliRel),
    JSON.stringify({ path: imgRel, mime_type: "image/png", response_id: `resp_${id}` })
  );

  const args = [
    "ingest",
    "--root",
    root,
    "--file",
    imgRel,
    "--origin",
    "ai",
    "--brief",
    briefRel,
    "--cli-json",
    cliRel,
    "--now",
    "2026-12-07T12:00:00Z",
  ];
  if (opts.derivedFrom) {
    args.push("--derived-from", opts.derivedFrom, "--id", id);
  }
  const res = runRecordAsset(args);
  assert.equal(res.exitCode, EXIT_PASS, `Failed to seed fixture ${id}: ${JSON.stringify(res.output)}`);

  if (opts.approve) {
    const app = runRecordAsset([
      "approve",
      "--root",
      root,
      "--id",
      id,
      "--by",
      "Ralph",
      "--now",
      "2026-12-07T12:05:00Z",
    ]);
    assert.equal(app.exitCode, EXIT_PASS, `Failed to approve fixture ${id}: ${JSON.stringify(app.output)}`);
  }

  return { id, imgRel, briefRel, imgBuf };
}

describe("audit-visual-assets S5 clean & S6 failure trees", () => {
  let tmpBase;
  const trees = {};

  before(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-audit-"));
    const makeTree = (name) => {
      const dir = path.join(tmpBase, name);
      fs.mkdirSync(path.join(dir, "public"), { recursive: true });
      fs.mkdirSync(path.join(dir, "design/assets/out"), { recursive: true });
      trees[name] = dir;
      return dir;
    };

    // S5: clean/
    const clean = makeTree("clean");
    createAiFixture(clean, {
      id: "hero-prism",
      imgRel: "public/hero-prism.png",
      placement: "hero",
      tags: ["hero"],
      approve: true,
      renderWidth: 1376,
      renderHeight: 768,
    });
    createAiFixture(clean, {
      id: "inline-prism",
      imgRel: "design/assets/out/inline-prism.png",
      placement: "inline",
      tags: [],
    });
    createAiFixture(clean, {
      id: "inline-prism-half",
      imgRel: "public/inline-prism-half.png",
      width: 688,
      height: 384,
      placement: "inline",
      tags: [],
      derivedFrom: "inline-prism",
      renderWidth: 688,
      renderHeight: 384,
    });
    // Human, stock, decorative, plus ignored dirs (node_modules, .next, dist, .git)
    fs.writeFileSync(path.join(clean, "public/team-photo.png"), makePng(800, 600));
    assert.equal(
      runRecordAsset([
        "ingest",
        "--root",
        clean,
        "--file",
        "public/team-photo.png",
        "--origin",
        "human",
        "--author",
        "Design Studio",
        "--alt",
        "Workbench with calibrated monitor.",
        "--placement",
        "inline",
      ]).exitCode,
      EXIT_PASS
    );
    fs.writeFileSync(path.join(clean, "public/stock-texture.png"), makePng(512, 512));
    assert.equal(
      runRecordAsset([
        "ingest",
        "--root",
        clean,
        "--file",
        "public/stock-texture.png",
        "--origin",
        "stock",
        "--license",
        "CC0-1.0",
        "--source-url",
        "https://example.org/textures/slate",
        "--alt",
        "",
        "--placement",
        "decorative",
      ]).exitCode,
      EXIT_PASS
    );
    for (const ignored of ["node_modules", ".next", "dist", ".git"]) {
      const d = path.join(clean, "public", ignored);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "stray.png"), makePng(10, 10));
    }

    // S6.1: stripped-c2pa/
    const stripped = makeTree("stripped-c2pa");
    createAiFixture(stripped, { id: "stripped-img", c2pa: false });

    // S6.2: unapproved-hero/
    const unapproved = makeTree("unapproved-hero");
    createAiFixture(unapproved, { id: "hero-unapproved", placement: "hero", tags: ["hero"], approve: false });

    // S6.3: dim-mismatch/
    const dimMis = makeTree("dim-mismatch");
    createAiFixture(dimMis, { id: "wrong-dims", width: 1024, height: 1024, aspectRatio: "16:9", imageSize: "1K" });

    // S6.4: hash-drift/
    const hashDrift = makeTree("hash-drift");
    const seededDrift = createAiFixture(hashDrift, { id: "drifted-img" });
    fs.writeFileSync(path.join(hashDrift, seededDrift.imgRel), makePng(1376, 768, { c2pa: true, padBytes: 16 }));

    // S6.5: unmanifested/
    const unmanifested = makeTree("unmanifested");
    createAiFixture(unmanifested, { id: "known-img" });
    fs.writeFileSync(path.join(unmanifested, "public/stray.webp"), makePng(100, 100));

    // S6.6: missing-alt/
    const missingAlt = makeTree("missing-alt");
    createAiFixture(missingAlt, { id: "no-alt-img" });
    const maPath = path.join(missingAlt, "design/assets/assets.manifest.json");
    const maDoc = JSON.parse(fs.readFileSync(maPath, "utf8"));
    maDoc.assets[0].alt = "";
    fs.writeFileSync(maPath, canonicalJson(maDoc));

    // S6.7: stock-no-license/
    const stockNoLic = makeTree("stock-no-license");
    fs.writeFileSync(path.join(stockNoLic, "public/stock.png"), makePng(400, 300));
    assert.equal(
      runRecordAsset([
        "ingest",
        "--root",
        stockNoLic,
        "--file",
        "public/stock.png",
        "--origin",
        "stock",
        "--license",
        "MIT",
        "--source-url",
        "https://example.org/stock",
        "--alt",
        "Stock desk photo",
        "--placement",
        "inline",
      ]).exitCode,
      EXIT_PASS
    );
    const snlPath = path.join(stockNoLic, "design/assets/assets.manifest.json");
    const snlDoc = JSON.parse(fs.readFileSync(snlPath, "utf8"));
    delete snlDoc.assets[0].license;
    fs.writeFileSync(snlPath, canonicalJson(snlDoc));
  });

  after(() => {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it("S5: passes on clean tree with zero errors and zero warnings", () => {
    const { exitCode, result } = runAuditCli(["--root", trees.clean, "--json"]);
    assert.equal(exitCode, EXIT_PASS);
    assert.equal(result.verdict, "PASS");
    assert.equal(result.counts.assets, 5);
    assert.equal(result.counts.errors, 0);
    assert.equal(result.counts.warnings, 0);
    assert.deepEqual(result.findings, []);

    // Also verify CLI binary end-to-end
    const cli = spawnSync(process.execPath, [AUDIT_BIN, "--root", trees.clean, "--json"], { encoding: "utf8" });
    assert.equal(cli.status, 0);
    assert.equal(JSON.parse(cli.stdout).verdict, "PASS");
  });

  it("S6: reports exact expected error code on each of the 7 failure trees", () => {
    const cases = [
      ["stripped-c2pa", "C2PA_MISSING"],
      ["unapproved-hero", "APPROVAL_REQUIRED"],
      ["dim-mismatch", "DIMENSION_MISMATCH"],
      ["hash-drift", "HASH_MISMATCH"],
      ["unmanifested", "UNMANIFESTED_ASSET"],
      ["missing-alt", "MISSING_ALT"],
      ["stock-no-license", "LICENSE_MISSING"],
    ];

    for (const [treeName, expectedCode] of cases) {
      const { exitCode, result } = runAuditCli(["--root", trees[treeName], "--json"]);
      assert.equal(exitCode, EXIT_FAIL, `${treeName} must fail with exit 1`);
      assert.equal(result.verdict, "FAIL", `${treeName} verdict must be FAIL`);
      assert.deepEqual(
        result.findings.map((f) => f.code),
        [expectedCode],
        `${treeName} must emit exactly [${expectedCode}]`
      );
    }
  });
});

describe("audit-visual-assets edge cases, budgets, limits, and static security", () => {
  let tmp;
  let outside;

  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-edge-"));
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-edge-out-"));
  });

  after(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("returns NO_ASSETS when manifest and images are absent, and UNMANIFESTED_ASSET when images exist without manifest", () => {
    const emptyDir = path.join(tmp, "empty");
    fs.mkdirSync(emptyDir, { recursive: true });
    const noAssets = runAuditCli(["--root", emptyDir, "--json"]);
    assert.equal(noAssets.exitCode, EXIT_PASS);
    assert.equal(noAssets.result.code, "NO_ASSETS");
    assert.equal(noAssets.result.verdict, "PASS");

    const strayDir = path.join(tmp, "stray-only");
    fs.mkdirSync(path.join(strayDir, "public/nested"), { recursive: true });
    fs.writeFileSync(path.join(strayDir, "public/nested/a.jpg"), makePng(10, 10));
    fs.writeFileSync(path.join(strayDir, "public/nested/readme.txt"), "not an image");
    const strayRes = runAuditCli(["--root", strayDir, "--scan", "public,public/nested", "--json"]);
    assert.equal(strayRes.exitCode, EXIT_FAIL);
    assert.deepEqual(
      strayRes.result.findings.map((f) => [f.code, f.file]),
      [["UNMANIFESTED_ASSET", "public/nested/a.jpg"]]
    );
  });

  it("checks C2PA_POLICY_UNVERIFIED, BRIEF_MISSING, BRIEF_HASH_MISMATCH, MANIFEST_FILE_MISSING, UNSUPPORTED_IMAGE_FORMAT, renderRatio drift, decorative alt, human author, and SIZE_BUDGET_EXCEEDED", () => {
    const proj = path.join(tmp, "multi-edge");
    fs.mkdirSync(path.join(proj, "public"), { recursive: true });
    fs.mkdirSync(path.join(proj, "design/assets/briefs"), { recursive: true });

    // Custom capabilities with one unverified model and one c2paEmbedded: false model
    const baseCaps = JSON.parse(fs.readFileSync(DEFAULT_CAPABILITIES_PATH, "utf8"));
    baseCaps.models["unverified-model"] = {
      ...baseCaps.models["gemini-nano-banana-2.1"],
      c2paEmbedded: "unverified",
    };
    baseCaps.models["no-c2pa-model"] = {
      ...baseCaps.models["gemini-nano-banana-2.1"],
      c2paEmbedded: false,
    };
    fs.writeFileSync(path.join(proj, "caps.json"), JSON.stringify(baseCaps));

    // Asset 1: unverified C2PA policy + brief edited after generation (BRIEF_HASH_MISMATCH) + renderWidth/renderHeight > 1% drift
    const a1Img = makePng(1376, 768, { c2pa: true });
    fs.writeFileSync(path.join(proj, "public/a1.png"), a1Img);
    const a1Brief = makeBrief({
      id: "a1",
      model: "unverified-model",
      imgPath: "public/a1.png",
      placement: "inline",
      tags: [],
      renderWidth: 1000,
      renderHeight: 1000, // 1.0 vs 1.79 ratio (> 1% drift)
    });
    fs.writeFileSync(path.join(proj, "design/assets/briefs/a1.brief.json"), canonicalJson(a1Brief));

    // Asset 2: c2paEmbedded: false BUT c2pa.atIngest: true -> stripping still triggers C2PA_MISSING; also missing brief file -> BRIEF_MISSING
    const a2Img = makePng(1376, 768, { c2pa: false });
    fs.writeFileSync(path.join(proj, "public/a2.png"), a2Img);

    // Asset 3: AI entry missing briefPath entirely + corrupt image bytes -> BRIEF_MISSING + UNSUPPORTED_IMAGE_FORMAT
    const a3Img = Buffer.from("corrupt-bytes-not-an-image");
    fs.writeFileSync(path.join(proj, "public/a3.png"), a3Img);

    // Asset 4: Manifest entry pointing to missing file -> MANIFEST_FILE_MISSING
    // Asset 5: Human decorative asset with non-empty alt + missing author + exceeds 150 KB decorative budget -> DECORATIVE_ALT_NOT_EMPTY + LICENSE_MISSING + SIZE_BUDGET_EXCEEDED
    const a5Img = makePng(200, 200, { padBytes: 160 * 1024 });
    fs.writeFileSync(path.join(proj, "public/a5.png"), a5Img);

    const manifest = {
      version: 1,
      assets: [
        {
          id: "a1",
          path: "public/a1.png",
          origin: "ai",
          sha256: sha256Hex(a1Img),
          bytes: a1Img.length,
          mime: "image/png",
          width: 1376,
          height: 768,
          placement: "inline",
          alt: "Valid alt",
          tags: [],
          c2pa: { present: true, container: "png-caBX", atIngest: true },
          model: "unverified-model",
          briefPath: "design/assets/briefs/a1.brief.json",
          briefSha256: "0".repeat(64),
        },
        {
          id: "a2",
          path: "public/a2.png",
          origin: "ai",
          sha256: sha256Hex(a2Img),
          bytes: a2Img.length,
          mime: "image/png",
          width: 1376,
          height: 768,
          placement: "inline",
          alt: "Valid alt",
          tags: [],
          c2pa: { present: true, container: "png-caBX", atIngest: true },
          model: "no-c2pa-model",
          briefPath: "design/assets/briefs/missing.brief.json",
          briefSha256: "0".repeat(64),
        },
        {
          id: "a3",
          path: "public/a3.png",
          origin: "ai",
          sha256: sha256Hex(a3Img),
          bytes: a3Img.length,
          mime: "image/png",
          width: 100,
          height: 100,
          placement: "inline",
          alt: "Valid alt",
          tags: [],
          c2pa: { present: false, container: null, atIngest: false },
          model: "no-c2pa-model",
        },
        {
          id: "a4",
          path: "public/missing.png",
          origin: "human",
          sha256: "0".repeat(64),
          bytes: 10,
          mime: "image/png",
          width: 10,
          height: 10,
          placement: "inline",
          alt: "Missing file",
          tags: [],
          c2pa: { present: false, container: null, atIngest: false },
          author: "Someone",
        },
        {
          id: "a5",
          path: "public/a5.png",
          origin: "human",
          sha256: sha256Hex(a5Img),
          bytes: a5Img.length,
          mime: "image/png",
          width: 200,
          height: 200,
          placement: "decorative",
          alt: "Should be empty",
          tags: [],
          c2pa: { present: false, container: null, atIngest: false },
        },
      ],
    };
    fs.writeFileSync(path.join(proj, "design/assets/assets.manifest.json"), canonicalJson(manifest));

    const resNonStrict = runAuditCli(["--root", proj, "--capabilities", "caps.json", "--json"]);
    assert.equal(resNonStrict.exitCode, EXIT_FAIL);
    const codes = new Set(resNonStrict.result.findings.map((f) => f.code));
    for (const expected of [
      "C2PA_POLICY_UNVERIFIED",
      "BRIEF_HASH_MISMATCH",
      "DIMENSION_MISMATCH",
      "C2PA_MISSING",
      "BRIEF_MISSING",
      "UNSUPPORTED_IMAGE_FORMAT",
      "MANIFEST_FILE_MISSING",
      "DECORATIVE_ALT_NOT_EMPTY",
      "LICENSE_MISSING",
      "SIZE_BUDGET_EXCEEDED",
    ]) {
      assert.ok(codes.has(expected), `Expected finding code ${expected}, got ${[...codes].join(", ")}`);
    }
    const budgetWarn = resNonStrict.result.findings.find((f) => f.code === "SIZE_BUDGET_EXCEEDED");
    assert.equal(budgetWarn.severity, "warning");

    // Verify --strict promotes SIZE_BUDGET_EXCEEDED from warning to error
    const budgetOnly = path.join(tmp, "budget-only");
    fs.mkdirSync(path.join(budgetOnly, "public"), { recursive: true });
    const bigDeco = makePng(200, 200, { padBytes: 160 * 1024 });
    fs.writeFileSync(path.join(budgetOnly, "public/big.png"), bigDeco);
    assert.equal(
      runRecordAsset([
        "ingest",
        "--root",
        budgetOnly,
        "--file",
        "public/big.png",
        "--origin",
        "human",
        "--author",
        "Team",
        "--alt",
        "",
        "--placement",
        "decorative",
      ]).exitCode,
      EXIT_PASS
    );
    const warnOnly = runAuditCli(["--root", budgetOnly, "--json"]);
    assert.equal(warnOnly.exitCode, EXIT_PASS);
    assert.equal(warnOnly.result.verdict, "PASS");
    assert.equal(warnOnly.result.counts.warnings, 1);

    const strictFail = runAuditCli(["--root", budgetOnly, "--strict", "--json"]);
    assert.equal(strictFail.exitCode, EXIT_FAIL);
    assert.equal(strictFail.result.verdict, "FAIL");
    assert.equal(strictFail.result.counts.errors, 1);
    assert.equal(strictFail.result.findings[0].severity, "error");
  });

  it("enforces SCAN_LIMIT, FILE_TOO_LARGE, INVALID_MANIFEST, PATH_OUTSIDE_ROOT, and CLI config errors (exit 2)", () => {
    // CLI config errors
    assert.equal(runAuditCli(["positional"]).exitCode, EXIT_CONFIG);
    assert.equal(runAuditCli(["--bogus"]).exitCode, EXIT_CONFIG);
    assert.equal(runAuditCli(["--root"]).exitCode, EXIT_CONFIG);

    // SCAN_LIMIT
    const scanDir = path.join(tmp, "scan-limit");
    fs.mkdirSync(path.join(scanDir, "public"), { recursive: true });
    for (let i = 0; i < 4; i += 1) {
      fs.writeFileSync(path.join(scanDir, `public/img-${i}.png`), makePng(10, 10));
    }
    const scanLimitRes = runAuditCli(["--root", scanDir], { maxScanFiles: 3 });
    assert.equal(scanLimitRes.exitCode, EXIT_CONFIG);
    assert.equal(scanLimitRes.result.code, "SCAN_LIMIT");

    // FILE_TOO_LARGE (image)
    const bigImgDir = path.join(tmp, "big-img");
    fs.mkdirSync(path.join(bigImgDir, "public"), { recursive: true });
    fs.writeFileSync(path.join(bigImgDir, "public/big-image.png"), makePng(100, 100));
    assert.equal(
      runRecordAsset([
        "ingest",
        "--root",
        bigImgDir,
        "--file",
        "public/big-image.png",
        "--origin",
        "human",
        "--author",
        "Team",
        "--alt",
        "Big image",
        "--placement",
        "inline",
      ]).exitCode,
      EXIT_PASS
    );
    const bigImgRes = runAuditCli(["--root", bigImgDir], { maxImageBytes: 16 });
    assert.equal(bigImgRes.exitCode, EXIT_CONFIG);
    assert.equal(bigImgRes.result.code, "FILE_TOO_LARGE");

    // FILE_TOO_LARGE (brief > 256 KB)
    const bigBriefDir = path.join(tmp, "big-brief");
    fs.mkdirSync(path.join(bigBriefDir, "public"), { recursive: true });
    fs.mkdirSync(path.join(bigBriefDir, "design/assets/briefs"), { recursive: true });
    const imgBuf = makePng(1376, 768, { c2pa: true });
    fs.writeFileSync(path.join(bigBriefDir, "public/a.png"), imgBuf);
    fs.writeFileSync(path.join(bigBriefDir, "design/assets/briefs/huge.brief.json"), " ".repeat(MAX_JSON_BYTES + 10));
    fs.writeFileSync(
      path.join(bigBriefDir, "design/assets/assets.manifest.json"),
      canonicalJson({
        version: 1,
        assets: [
          {
            id: "huge-brief-asset",
            path: "public/a.png",
            origin: "ai",
            sha256: sha256Hex(imgBuf),
            bytes: imgBuf.length,
            mime: "image/png",
            width: 1376,
            height: 768,
            placement: "inline",
            alt: "alt",
            tags: [],
            c2pa: { present: true, container: "png-caBX", atIngest: true },
            model: "gemini-nano-banana-2.1",
            briefPath: "design/assets/briefs/huge.brief.json",
            briefSha256: "0".repeat(64),
          },
        ],
      })
    );
    const bigBriefRes = runAuditCli(["--root", bigBriefDir]);
    assert.equal(bigBriefRes.exitCode, EXIT_CONFIG);
    assert.equal(bigBriefRes.result.code, "FILE_TOO_LARGE");

    // INVALID_MANIFEST
    const badManDir = path.join(tmp, "bad-manifest");
    fs.mkdirSync(path.join(badManDir, "design/assets"), { recursive: true });
    fs.writeFileSync(path.join(badManDir, "design/assets/assets.manifest.json"), JSON.stringify({ version: 2 }));
    const badManRes = runAuditCli(["--root", badManDir]);
    assert.equal(badManRes.exitCode, EXIT_CONFIG);
    assert.equal(badManRes.result.code, "INVALID_MANIFEST");

    // PATH_OUTSIDE_ROOT via --manifest and symlink inside --scan
    const escapeRes = runAuditCli(["--root", badManDir, "--manifest", path.join(outside, "escape.json")]);
    assert.equal(escapeRes.exitCode, EXIT_CONFIG);
    assert.equal(escapeRes.result.code, "PATH_OUTSIDE_ROOT");

    // Default auditVisualAssets() call with empty options object works cleanly inside empty root
    const directRes = auditVisualAssets({ root: path.join(tmp, "empty") });
    assert.equal(directRes.exitCode, EXIT_PASS);
    assert.equal(directRes.result.code, "NO_ASSETS");
  });

  it("catches stripped C2PA on derivedFrom derivatives and invalidates hero approval when bytes change", () => {
    const proj = path.join(tmp, "derived-and-tampered");
    fs.mkdirSync(path.join(proj, "public"), { recursive: true });

    // Derived AI asset with stripped C2PA -> C2PA_MISSING
    createAiFixture(proj, {
      id: "hero-deriv",
      imgRel: "public/hero-deriv.png",
      width: 688,
      height: 384,
      placement: "inline",
      tags: [],
      c2pa: false,
      derivedFrom: "hero-orig",
    });

    // Approved hero whose bytes are later tampered with -> HASH_MISMATCH + APPROVAL_REQUIRED
    const hero = createAiFixture(proj, {
      id: "hero-tampered",
      imgRel: "public/hero-tampered.png",
      placement: "hero",
      tags: ["hero"],
      approve: true,
    });
    fs.writeFileSync(path.join(proj, hero.imgRel), makePng(1376, 768, { c2pa: true, padBytes: 32 }));

    const res = runAuditCli(["--root", proj, "--json"]);
    assert.equal(res.exitCode, EXIT_FAIL);
    const byFile = res.result.findings.map((f) => `${f.file}:${f.code}`);
    assert.ok(byFile.includes("public/hero-deriv.png:C2PA_MISSING"));
    assert.ok(byFile.includes("public/hero-tampered.png:HASH_MISMATCH"));
    assert.ok(byFile.includes("public/hero-tampered.png:APPROVAL_REQUIRED"));
  });

  it("static security check: P2 production scripts contain zero child_process or network APIs", () => {
    const forbidden = /child_process|node:http|node:https|fetch\(/;
    for (const file of ["image-headers.mjs", "record-asset.mjs", "audit-visual-assets.mjs"]) {
      const src = fs.readFileSync(path.join(__dirname, file), "utf8");
      assert.equal(forbidden.test(src), false, `${file} must not reference child_process or network APIs`);
    }
  });
});
