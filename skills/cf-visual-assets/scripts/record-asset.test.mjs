import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { EXIT_CONFIG, EXIT_FAIL, EXIT_PASS, canonicalJson, sha256Hex } from "./brief-schema.mjs";
import { runRecordAsset } from "./record-asset.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECORD_BIN = path.join(__dirname, "record-asset.mjs");

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  return Buffer.concat([lenBuf, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
}

function makePng(width, height, { c2pa = false, extraText = null } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const extras = [];
  if (c2pa) extras.push(pngChunk("caBX", Buffer.from("c2pa-jumbf-manifest")));
  if (extraText) extras.push(pngChunk("tEXt", Buffer.from(extraText)));
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), ...extras, pngChunk("IEND", Buffer.alloc(0))]);
}

function sampleBrief(overrides = {}) {
  return {
    version: 1,
    id: "hero-prism",
    operation: "generate",
    intent: {
      verb: "Photograph",
      subject: "a frosted glass prism on dark slate",
    },
    output: {
      model: "gemini-nano-banana-2.1",
      aspectRatio: "16:9",
      imageSize: "1K",
      mimeType: "image/png",
      path: "design/assets/out/hero-prism.png",
    },
    usage: {
      placement: "hero",
      alt: "Frosted glass prism illuminated with cyan and violet light.",
      renderWidth: 1376,
      renderHeight: 768,
    },
    tags: ["hero"],
    ...overrides,
  };
}

describe("record-asset ingest, approve, and remove", () => {
  let root;
  let outside;

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-rec-"));
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-rec-out-"));
    fs.mkdirSync(path.join(root, "design/assets/briefs"), { recursive: true });
    fs.mkdirSync(path.join(root, "design/assets/prompts"), { recursive: true });
    fs.mkdirSync(path.join(root, "design/assets/out"), { recursive: true });
    fs.mkdirSync(path.join(root, "public/media"), { recursive: true });
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("ingests AI assets, approves Human-Lit assets, preserves approval on identical re-ingest, and clears approval on sha256 change", () => {
    const imgRel = "design/assets/out/hero-prism.png";
    const imgAbs = path.join(root, imgRel);
    const imgV1 = makePng(1376, 768, { c2pa: true });
    fs.writeFileSync(imgAbs, imgV1);

    const briefRel = "design/assets/briefs/hero-prism.brief.json";
    fs.writeFileSync(path.join(root, briefRel), canonicalJson(sampleBrief()));

    const promptRel = "design/assets/prompts/hero-prism.prompt.txt";
    fs.writeFileSync(path.join(root, promptRel), "Photograph a frosted glass prism on dark slate.\n");

    const cliJsonRel = "design/assets/out/hero-prism.cli.json";
    fs.writeFileSync(
      path.join(root, cliJsonRel),
      JSON.stringify({ path: imgRel, mime_type: "image/png", response_id: "resp_001" })
    );

    // 1. Ingest AI asset
    const res1 = runRecordAsset([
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
      cliJsonRel,
      "--prompt-file",
      promptRel,
      "--now",
      "2026-12-07T12:00:00Z",
      "--json",
    ]);
    assert.equal(res1.exitCode, EXIT_PASS);
    assert.equal(res1.output.entry.id, "hero-prism");
    assert.equal(res1.output.entry.sha256, sha256Hex(imgV1));
    assert.equal(res1.output.entry.c2pa.present, true);
    assert.equal(res1.output.entry.c2pa.container, "png-caBX");
    assert.equal(res1.output.entry.c2pa.atIngest, true);
    assert.equal(res1.output.entry.promptSha256, sha256Hex("Photograph a frosted glass prism on dark slate.\n"));
    assert.equal(res1.output.entry.generatedAt, "2026-12-07T12:00:00.000Z");

    // Verify atomic write left no .tmp files
    const manifestDirEntries = fs.readdirSync(path.join(root, "design/assets"));
    assert.equal(manifestDirEntries.some((n) => n.endsWith(".tmp")), false);

    // 2. Approve Human-Lit hero asset
    const approveRes = runRecordAsset([
      "approve",
      "--root",
      root,
      "--id",
      "hero-prism",
      "--by",
      "Ralph",
      "--note",
      "Reviewed contrast and composition",
      "--now",
      "2026-12-07T12:05:00Z",
      "--json",
    ]);
    assert.equal(approveRes.exitCode, EXIT_PASS);
    assert.equal(approveRes.output.approval.approvedBy, "Ralph");
    assert.equal(approveRes.output.approval.sha256AtApproval, sha256Hex(imgV1));
    assert.equal(approveRes.output.approval.briefSha256AtApproval, res1.output.entry.briefSha256);

    // 3. Re-ingest identical bytes -> approval preserved
    const reingestSame = runRecordAsset([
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
      cliJsonRel,
      "--now",
      "2026-12-07T12:10:00Z",
    ]);
    assert.equal(reingestSame.exitCode, EXIT_PASS);
    assert.equal(reingestSame.output.approvalCleared, false);
    assert.deepEqual(reingestSame.output.entry.approval, approveRes.output.approval);

    // 4. Re-ingest changed bytes -> approval cleared
    const imgV2 = makePng(1376, 768, { c2pa: true, extraText: "Revision\0v2" });
    fs.writeFileSync(imgAbs, imgV2);
    const reingestChanged = runRecordAsset([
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
      cliJsonRel,
      "--now",
      "2026-12-07T12:15:00Z",
    ]);
    assert.equal(reingestChanged.exitCode, EXIT_PASS);
    assert.equal(reingestChanged.output.approvalCleared, true);
    assert.equal(reingestChanged.output.entry.approval, undefined);
    assert.equal(reingestChanged.output.entry.sha256, sha256Hex(imgV2));

    // 5. Ingest AI derivative with --derived-from and prompt_sha256 in cli-json
    const derivRel = "design/assets/out/hero-prism-small.png";
    fs.writeFileSync(path.join(root, derivRel), makePng(688, 384, { c2pa: true }));
    const derivCliRel = "design/assets/out/hero-prism-small.cli.json";
    const fakePromptHash = sha256Hex("derived prompt");
    fs.writeFileSync(
      path.join(root, derivCliRel),
      JSON.stringify({ path: derivRel, mime_type: "image/png", response_id: "resp_002", prompt_sha256: fakePromptHash })
    );
    const derivRes = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      derivRel,
      "--origin",
      "ai",
      "--id",
      "hero-prism-small",
      "--derived-from",
      "hero-prism",
      "--brief",
      briefRel,
      "--cli-json",
      derivCliRel,
      "--now",
      "2026-12-07T12:20:00Z",
    ]);
    assert.equal(derivRes.exitCode, EXIT_PASS);
    assert.equal(derivRes.output.entry.derivedFrom, "hero-prism");
    assert.equal(derivRes.output.entry.promptSha256, fakePromptHash);
  });

  it("ingests human & stock assets, enforces APPROVE_NOT_NEEDED, sorts manifest canonically, and removes entries", () => {
    const humanRel = "public/media/studio-shot.png";
    fs.writeFileSync(path.join(root, humanRel), makePng(800, 600));
    const humanRes = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      humanRel,
      "--origin",
      "human",
      "--author",
      "Studio Team",
      "--alt",
      "Studio photography of an optical workbench.",
      "--placement",
      "inline",
    ]);
    assert.equal(humanRes.exitCode, EXIT_PASS);
    assert.equal(humanRes.output.entry.id, "studio-shot"); // derived slug
    assert.equal(humanRes.output.entry.author, "Studio Team");

    // Refuses approve when zero Human-Lit tags
    const notNeeded = runRecordAsset([
      "approve",
      "--root",
      root,
      "--id",
      "studio-shot",
      "--by",
      "Ralph",
    ]);
    assert.equal(notNeeded.exitCode, EXIT_FAIL);
    assert.equal(notNeeded.output.code, "APPROVE_NOT_NEEDED");

    // Stock decorative asset with empty --alt ""
    const stockRel = "public/media/bg-grain.png";
    fs.writeFileSync(path.join(root, stockRel), makePng(400, 400));
    const stockRes = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      stockRel,
      "--origin",
      "stock",
      "--id",
      "aa-stock-bg",
      "--license",
      "CC0-1.0",
      "--source-url",
      "https://example.org/assets/bg-grain",
      "--alt",
      "",
      "--placement",
      "decorative",
      "--tags",
      "",
    ]);
    assert.equal(stockRes.exitCode, EXIT_PASS);
    assert.equal(stockRes.output.entry.alt, "");
    assert.equal(stockRes.output.entry.license, "CC0-1.0");

    // Verify canonical sorting by id
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "design/assets/assets.manifest.json"), "utf8"));
    const ids = manifest.assets.map((a) => a.id);
    assert.deepEqual(ids, [...ids].sort());
    assert.equal(ids[0], "aa-stock-bg");

    // Remove entry
    const rmRes = runRecordAsset(["remove", "--root", root, "--id", "aa-stock-bg"]);
    assert.equal(rmRes.exitCode, EXIT_PASS);
    const manifestAfter = JSON.parse(fs.readFileSync(path.join(root, "design/assets/assets.manifest.json"), "utf8"));
    assert.equal(manifestAfter.assets.some((a) => a.id === "aa-stock-bg"), false);

    // Removing missing entry fails with exit 1 ASSET_NOT_FOUND
    const rmMissing = runRecordAsset(["remove", "--root", root, "--id", "does-not-exist"]);
    assert.equal(rmMissing.exitCode, EXIT_FAIL);
    assert.equal(rmMissing.output.code, "ASSET_NOT_FOUND");
  });

  it("rejects invalid CLI flags, path escapes, cli-json mismatches, bad alt/urls, and limits", () => {
    assert.equal(runRecordAsset([]).exitCode, EXIT_CONFIG);
    assert.equal(runRecordAsset(["bogus"]).exitCode, EXIT_CONFIG);
    assert.equal(runRecordAsset(["remove", "positional"]).exitCode, EXIT_CONFIG);
    assert.equal(runRecordAsset(["remove", "--unknown", "1"]).exitCode, EXIT_CONFIG);
    assert.equal(runRecordAsset(["remove", "--id"]).exitCode, EXIT_CONFIG);

    // Path escape outside root
    const outsideImg = path.join(outside, "escape.png");
    fs.writeFileSync(outsideImg, makePng(100, 100));
    const escapeRes = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      outsideImg,
      "--origin",
      "human",
      "--author",
      "A",
      "--alt",
      "B",
      "--placement",
      "inline",
    ]);
    assert.equal(escapeRes.exitCode, EXIT_CONFIG);
    assert.equal(escapeRes.output.code, "PATH_OUTSIDE_ROOT");

    // CLI json mismatch & missing fields
    const imgRel = "design/assets/out/hero-prism.png";
    const otherRel = "public/media/studio-shot.png";
    const briefRel = "design/assets/briefs/hero-prism.brief.json";
    const badCliRel = "design/assets/out/bad.cli.json";
    fs.writeFileSync(path.join(root, badCliRel), JSON.stringify({ path: otherRel, mime_type: "image/png", response_id: "r1" }));

    const mismatchRes = runRecordAsset([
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
      badCliRel,
    ]);
    assert.equal(mismatchRes.exitCode, EXIT_FAIL);
    assert.equal(mismatchRes.output.code, "CLI_JSON_PATH_MISMATCH");

    fs.writeFileSync(path.join(root, badCliRel), JSON.stringify({ path: imgRel }));
    const missingCliKeys = runRecordAsset([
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
      badCliRel,
    ]);
    assert.equal(missingCliKeys.exitCode, EXIT_FAIL);
    assert.equal(missingCliKeys.output.code, "INVALID_CLI_JSON");

    // Corrupt image bytes
    const corruptRel = "public/media/corrupt.png";
    fs.writeFileSync(path.join(root, corruptRel), Buffer.from("not-a-valid-image-buffer"));
    const corruptRes = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      corruptRel,
      "--origin",
      "human",
      "--author",
      "A",
      "--alt",
      "Valid alt",
      "--placement",
      "inline",
    ]);
    assert.equal(corruptRes.exitCode, EXIT_FAIL);
    assert.equal(corruptRes.output.code, "UNSUPPORTED_IMAGE_FORMAT");

    // FILE_TOO_LARGE limit
    const tooBig = runRecordAsset(
      [
        "ingest",
        "--root",
        root,
        "--file",
        otherRel,
        "--origin",
        "human",
        "--author",
        "A",
        "--alt",
        "Valid alt",
        "--placement",
        "inline",
      ],
      { maxImageBytes: 10 }
    );
    assert.equal(tooBig.exitCode, EXIT_CONFIG);
    assert.equal(tooBig.output.code, "FILE_TOO_LARGE");

    // MANIFEST_LIMIT_EXCEEDED
    const maxCap = runRecordAsset(
      [
        "ingest",
        "--root",
        root,
        "--file",
        otherRel,
        "--origin",
        "human",
        "--id",
        "brand-new-asset",
        "--author",
        "A",
        "--alt",
        "Valid alt",
        "--placement",
        "inline",
      ],
      { maxAssets: 1 }
    );
    assert.equal(maxCap.exitCode, EXIT_CONFIG);
    assert.equal(maxCap.output.code, "MANIFEST_LIMIT_EXCEEDED");

    // Non-https stock URL & decorative non-empty alt
    const badUrl = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      otherRel,
      "--origin",
      "stock",
      "--license",
      "MIT",
      "--source-url",
      "http://insecure.example/img",
      "--alt",
      "desc",
      "--placement",
      "inline",
    ]);
    assert.equal(badUrl.exitCode, EXIT_CONFIG);
    assert.equal(badUrl.output.code, "INVALID_SOURCE_URL");

    const badDecoAlt = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      otherRel,
      "--origin",
      "human",
      "--author",
      "A",
      "--alt",
      "not empty",
      "--placement",
      "decorative",
    ]);
    assert.equal(badDecoAlt.exitCode, EXIT_FAIL);
    assert.equal(badDecoAlt.output.code, "DECORATIVE_ALT_NOT_EMPTY");

    // CLI subprocess smoke check
    const cli = spawnSync(
      process.execPath,
      [RECORD_BIN, "approve", "--root", root, "--id", "hero-prism", "--by", "Ralph", "--json"],
      { encoding: "utf8" }
    );
    assert.equal(cli.status, 0);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.action, "approve");
  });

  it("validates missing/invalid flags, tags, timestamps, briefs, and missing/malformed manifests", () => {
    const otherRel = "public/media/studio-shot.png";
    const imgRel = "design/assets/out/hero-prism.png";
    const cliJsonRel = "design/assets/out/hero-prism.cli.json";

    assert.equal(runRecordAsset(["ingest", "--root", root]).output.code, "MISSING_FLAG");
    assert.equal(runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "other"]).output.code, "INVALID_ORIGIN");
    assert.equal(runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "ai"]).output.code, "MISSING_FLAG");
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "bad", "--alt", "a", "--author", "b"]).output.code,
      "INVALID_PLACEMENT"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--author", "b"]).output.code,
      "MISSING_ALT"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--alt", "   ", "--author", "b"]).output.code,
      "MISSING_ALT"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--alt", "a".repeat(251), "--author", "b"]).output.code,
      "INVALID_ALT"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--alt", "ok"]).output.code,
      "MISSING_AUTHOR"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "stock", "--placement", "inline", "--alt", "ok"]).output.code,
      "MISSING_LICENSE"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "stock", "--placement", "inline", "--alt", "ok", "--license", "MIT"]).output.code,
      "MISSING_SOURCE_URL"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "stock", "--placement", "inline", "--alt", "ok", "--license", "MIT", "--source-url", "not a url"]).output.code,
      "INVALID_SOURCE_URL"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--alt", "ok", "--author", "b", "--tags", "bogus-tag"]).output.code,
      "INVALID_TAG"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--alt", "ok", "--author", "b", "--now", "not-a-date"]).output.code,
      "INVALID_TIMESTAMP"
    );
    assert.equal(
      runRecordAsset(["ingest", "--root", root, "--file", otherRel, "--origin", "human", "--placement", "inline", "--alt", "ok", "--author", "b", "--id", "X"]).output.code,
      "INVALID_ID"
    );

    // Invalid brief on AI ingest
    const badBriefRel = "design/assets/briefs/bad.brief.json";
    fs.writeFileSync(path.join(root, badBriefRel), JSON.stringify({ version: 1, id: "bad" }));
    const badBriefRes = runRecordAsset([
      "ingest",
      "--root",
      root,
      "--file",
      imgRel,
      "--origin",
      "ai",
      "--brief",
      badBriefRel,
      "--cli-json",
      cliJsonRel,
    ]);
    assert.equal(badBriefRes.exitCode, EXIT_FAIL);

    // Missing/bad approve & remove args and missing manifest
    assert.equal(runRecordAsset(["approve", "--root", root, "--id", "X", "--by", "Ralph"]).output.code, "INVALID_ID");
    assert.equal(runRecordAsset(["approve", "--root", root, "--id", "hero-prism"]).output.code, "MISSING_APPROVER");
    assert.equal(runRecordAsset(["approve", "--root", root, "--id", "missing-id", "--by", "Ralph"]).output.code, "ASSET_NOT_FOUND");
    assert.equal(runRecordAsset(["remove", "--root", root, "--id", "X"]).output.code, "INVALID_ID");

    const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-rec-empty-"));
    try {
      assert.equal(runRecordAsset(["approve", "--root", emptyRoot, "--id", "hero-prism", "--by", "Ralph"]).output.code, "MANIFEST_NOT_FOUND");
      assert.equal(runRecordAsset(["remove", "--root", emptyRoot, "--id", "hero-prism"]).output.code, "MANIFEST_NOT_FOUND");
      fs.mkdirSync(path.join(emptyRoot, "design/assets"), { recursive: true });
      fs.writeFileSync(path.join(emptyRoot, "design/assets/assets.manifest.json"), JSON.stringify({ version: 99 }));
      assert.equal(runRecordAsset(["remove", "--root", emptyRoot, "--id", "hero-prism"]).output.code, "INVALID_MANIFEST");
    } finally {
      fs.rmSync(emptyRoot, { recursive: true, force: true });
    }
  });
});
