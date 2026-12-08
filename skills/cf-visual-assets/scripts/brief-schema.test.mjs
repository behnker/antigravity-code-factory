import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  LINT_RULES,
  MAX_JSON_BYTES,
  canonicalJson,
  confinePath,
  isDirectExecution,
  isValidRelPath,
  loadCapabilities,
  loadLintRules,
  readJsonBounded,
  sha256Hex,
  sortFindings,
  validateBrief,
} from "./brief-schema.mjs";

function baseBrief(overrides = {}) {
  return {
    version: 1,
    id: "hero-glass-prism",
    operation: "generate",
    intent: {
      verb: "Photograph",
      subject: "a frosted glass prism on a dark slate studio table",
      action: "refracting soft cyan and violet rim light",
      location: "in a minimalist dark studio",
      composition: "centered medium shot with clean negative space",
      style: "editorial studio product photography",
    },
    creativeDirection: {
      lighting: "soft cyan key light left and violet rim light right",
      camera: "medium-format studio camera",
      lens: "85mm macro prime",
      colorGrade: "cool slate midtones with crisp highlights",
      materials: ["frosted optical glass", "honed dark slate"],
    },
    styleFromTokens: false,
    output: {
      model: "gemini-nano-banana-2.1",
      aspectRatio: "16:9",
      imageSize: "1K",
      mimeType: "image/jpeg",
      path: "design/assets/out/hero-glass-prism.jpg",
    },
    usage: {
      placement: "hero",
      alt: "Frosted glass prism resting on dark slate illuminated by soft cyan and violet studio rim light.",
      renderWidth: 1376,
      renderHeight: 768,
    },
    tags: ["hero"],
    ...overrides,
  };
}

describe("model-capabilities.json completeness & policy", () => {
  it("contains complete outputDimensions for every ratio x size and zero unverified c2pa policies", () => {
    const caps = loadCapabilities();
    assert.equal(caps.version, 1);
    assert.ok(caps.leadVerbs.length >= 16);
    assert.equal(caps.humanLitTags.length, 5);
    for (const [modelId, model] of Object.entries(caps.models)) {
      assert.equal(typeof model.c2paEmbedded, "boolean", `${modelId} must not ship unverified`);
      assert.ok(model.maxReferences >= 1);
      for (const ar of model.aspectRatios) {
        for (const sz of model.imageSizes) {
          const dims = model.outputDimensions[ar][sz];
          assert.equal(dims.length, 2);
          assert.ok(dims[0] > 0 && dims[1] > 0);
        }
      }
    }
    assert.deepEqual(caps.models["gemini-nano-banana-2.1"].outputDimensions["16:9"]["1K"], [1376, 768]);
    assert.ok(!caps.models["gemini-nano-banana-2.1"].imageSizes.includes("512"));
  });

  it("loads LINT_RULES and rejects malformed capability/lint files", () => {
    assert.ok(Array.isArray(LINT_RULES) && LINT_RULES.length === 5);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-caps-"));
    try {
      const badCap = path.join(tmp, "bad-cap.json");
      fs.writeFileSync(badCap, JSON.stringify({ version: 2 }));
      assert.throws(() => loadCapabilities(badCap), /Invalid capabilities/);

      const missingTables = path.join(tmp, "missing-tables.json");
      fs.writeFileSync(missingTables, JSON.stringify({ version: 1, models: {} }));
      assert.throws(() => loadCapabilities(missingTables), /Missing top-level/);

      const badModel = path.join(tmp, "bad-model.json");
      fs.writeFileSync(
        badModel,
        JSON.stringify({ version: 1, leadVerbs: [], humanLitTags: [], sizeBudgetsKB: {}, models: { x: {} } })
      );
      assert.throws(() => loadCapabilities(badModel), /Malformed model/);

      const missingAr = path.join(tmp, "missing-ar.json");
      fs.writeFileSync(
        missingAr,
        JSON.stringify({
          version: 1,
          leadVerbs: [],
          humanLitTags: [],
          sizeBudgetsKB: {},
          models: { x: { maxReferences: 1, aspectRatios: ["1:1"], imageSizes: ["1K"], outputDimensions: {} } },
        })
      );
      assert.throws(() => loadCapabilities(missingAr), /Missing outputDimensions\["1:1"\]/);

      const missingSz = path.join(tmp, "missing-sz.json");
      fs.writeFileSync(
        missingSz,
        JSON.stringify({
          version: 1,
          leadVerbs: [],
          humanLitTags: [],
          sizeBudgetsKB: {},
          models: { x: { maxReferences: 1, aspectRatios: ["1:1"], imageSizes: ["1K"], outputDimensions: { "1:1": {} } } },
        })
      );
      assert.throws(() => loadCapabilities(missingSz), /Missing outputDimensions\["1:1"\]\["1K"\]/);

      const badRules = path.join(tmp, "bad-rules.json");
      fs.writeFileSync(badRules, JSON.stringify({ version: 2 }));
      assert.throws(() => loadLintRules(badRules), /Invalid lint rules/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("validateBrief across all 5 operations", () => {
  const caps = loadCapabilities();

  it("accepts valid generate, reference-composite, edit, grounded, and typographic briefs", () => {
    assert.deepEqual(validateBrief(baseBrief(), caps), { ok: true, errors: [] });

    const refBrief = baseBrief({
      operation: "reference-composite",
      references: [{ path: "design/assets/refs/prism.jpg", label: "Prism", role: "hero object" }],
      relationship: "Place Prism at center stage on the dark slate desk.",
    });
    assert.equal(validateBrief(refBrief, caps).ok, true);

    const editBrief = baseBrief({
      operation: "edit",
      baseImage: "design/assets/out/base.jpg",
      preserve: ["prism geometry", "camera angle"],
      change: ["shift rim light to warm amber"],
      references: [{ path: "design/assets/refs/amber.jpg", label: "Amber", role: "lighting reference" }],
    });
    assert.equal(validateBrief(editBrief, caps).ok, true);

    const groundedBrief = baseBrief({
      operation: "grounded",
      grounding: {
        search: "Mediterranean sea cliff geology in Ibiza",
        analysis: "Extract limestone layering and warm terracotta soil palette",
      },
      tags: ["hero", "grounded-claim"],
    });
    assert.equal(validateBrief(groundedBrief, caps).ok, true);

    const typoBrief = baseBrief({
      operation: "typographic",
      text: [{ content: "DESIGN CONTRACTS", font: "Space Grotesk Bold", language: "en", placement: "top center" }],
      localize: ["es-ES"],
      tags: ["hero", "localized-copy"],
    });
    assert.equal(validateBrief(typoBrief, caps).ok, true);

    const decorativeBrief = baseBrief({
      usage: { placement: "decorative", alt: "" },
      tags: [],
    });
    assert.equal(validateBrief(decorativeBrief, caps).ok, true);
  });

  it("rejects non-object, bad top-level/intent/creativeDirection/text/localize/styleFromTokens/output/usage/tags fields", () => {
    const nonObj = validateBrief(null, caps);
    assert.equal(nonObj.ok, false);
    assert.equal(nonObj.errors[0].code, "BRIEF_SCHEMA_INVALID");

    const bad = validateBrief(
      {
        version: 2,
        id: "BAD_ID!",
        operation: "unknown-op",
        intent: "nope",
        creativeDirection: "nope",
        text: "nope",
        localize: ["INVALID_LOCALE"],
        styleFromTokens: "yes",
        output: "nope",
        usage: "nope",
        tags: "nope",
      },
      caps
    );
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.length >= 10);

    const badNested = validateBrief(
      baseBrief({
        intent: { verb: "x", subject: "ab", action: "", location: "", composition: "", style: "" },
        creativeDirection: { lighting: "", camera: "", lens: "", colorGrade: "", materials: [""] },
        text: [null, { content: "", font: "", language: "english", placement: "" }],
        output: { model: "gemini-nano-banana-2.1", aspectRatio: "16:9", imageSize: "1K", mimeType: "image/gif", path: "../escape.png" },
        usage: { placement: "sidebar", alt: 123, renderWidth: 0, renderHeight: 99999 },
        tags: ["hero", "hero", "unknown-tag"],
      }),
      caps
    );
    assert.equal(badNested.ok, false);
    assert.ok(badNested.errors.some((e) => e.path === "/intent/verb"));
    assert.ok(badNested.errors.some((e) => e.path === "/creativeDirection/materials"));
    assert.ok(badNested.errors.some((e) => e.path === "/text/1/language"));
    assert.ok(badNested.errors.some((e) => e.path === "/output/mimeType"));
    assert.ok(badNested.errors.some((e) => e.path === "/usage/renderWidth"));
  });

  it("reports specific model, ratio, size, reference, edit, alt, and tag error codes", () => {
    assert.ok(
      validateBrief(baseBrief({ output: { ...baseBrief().output, model: "bogus-model" } }), caps).errors.some(
        (e) => e.code === "UNKNOWN_MODEL"
      )
    );
    assert.ok(
      validateBrief(
        baseBrief({ output: { ...baseBrief().output, model: "gemini-3-pro-image", aspectRatio: "1:8" } }),
        caps
      ).errors.some((e) => e.code === "UNSUPPORTED_ASPECT_RATIO")
    );
    assert.ok(
      validateBrief(
        baseBrief({ output: { ...baseBrief().output, model: "gemini-3.1-flash-lite-image", imageSize: "4K" } }),
        caps
      ).errors.some((e) => e.code === "UNSUPPORTED_IMAGE_SIZE")
    );

    const tooManyRefs = baseBrief({
      operation: "reference-composite",
      output: { ...baseBrief().output, model: "gemini-3.1-flash-lite-image" },
      references: [
        { path: "a.png", label: "A", role: "obj" },
        { path: "b.png", label: "B", role: "obj" },
      ],
      relationship: "Combine A and B.",
    });
    assert.ok(validateBrief(tooManyRefs, caps).errors.some((e) => e.code === "TOO_MANY_REFERENCES"));

    const badRefComposite = baseBrief({
      operation: "reference-composite",
      references: [],
      relationship: "",
    });
    assert.ok(validateBrief(badRefComposite, caps).errors.some((e) => e.path === "/references"));
    assert.ok(validateBrief(badRefComposite, caps).errors.some((e) => e.path === "/relationship"));

    const badRefItem = baseBrief({
      operation: "reference-composite",
      references: [null, { path: "/abs.png", label: "", role: "" }],
      relationship: "Rel",
    });
    assert.ok(validateBrief(badRefItem, caps).errors.some((e) => e.path === "/references/0"));
    assert.ok(validateBrief(badRefItem, caps).errors.some((e) => e.path === "/references/1/path"));

    const editMissing = baseBrief({
      operation: "edit",
      baseImage: "",
      preserve: [],
      change: [],
      references: "bad",
    });
    const editCodes = validateBrief(editMissing, caps).errors.map((e) => e.code);
    assert.ok(editCodes.includes("EDIT_MISSING_BASE"));
    assert.ok(editCodes.includes("EDIT_MISSING_PRESERVE"));

    const editBadPathAndCount = baseBrief({
      operation: "edit",
      output: { ...baseBrief().output, model: "gemini-3.1-flash-lite-image" },
      baseImage: "../bad.jpg",
      preserve: [""],
      change: ["change color"],
      references: [{ path: "ref.jpg", label: "R", role: "style" }],
    });
    const editBadCodes = validateBrief(editBadPathAndCount, caps).errors.map((e) => e.code);
    assert.ok(editBadCodes.includes("TOO_MANY_REFERENCES"));
    assert.ok(editBadCodes.includes("BRIEF_SCHEMA_INVALID"));

    assert.ok(validateBrief(baseBrief({ operation: "grounded", tags: ["hero"] }), caps).errors.some((e) => e.code === "TAG_REQUIRED"));
    assert.ok(validateBrief(baseBrief({ operation: "typographic" }), caps).errors.some((e) => e.path === "/text"));
    assert.ok(validateBrief(baseBrief({ localize: ["es"], tags: ["hero"] }), caps).errors.some((e) => e.code === "TAG_REQUIRED"));
    assert.ok(validateBrief(baseBrief({ tags: [] }), caps).errors.some((e) => e.code === "TAG_REQUIRED"));
    assert.ok(
      validateBrief(baseBrief({ usage: { placement: "decorative", alt: "should be empty" }, tags: [] }), caps).errors.some(
        (e) => e.code === "DECORATIVE_ALT_NOT_EMPTY"
      )
    );
    assert.ok(
      validateBrief(baseBrief({ usage: { placement: "inline", alt: "   " }, tags: [] }), caps).errors.some(
        (e) => e.code === "MISSING_ALT"
      )
    );
    assert.ok(
      validateBrief(baseBrief({ usage: { placement: "inline", alt: "a".repeat(251) }, tags: [] }), caps).errors.some(
        (e) => e.code === "BRIEF_SCHEMA_INVALID"
      )
    );
  });
});

describe("canonicalJson, sha256Hex, confinePath, readJsonBounded & helpers", () => {
  it("produces deterministic sorted canonicalJson, sha256Hex, and sorted findings", () => {
    const a = canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } });
    const b = canonicalJson({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 });
    assert.equal(a, b);
    assert.ok(a.endsWith("\n"));
    assert.equal(sha256Hex("abc").length, 64);

    const sorted = sortFindings([
      { file: "b.json", path: "/z", code: "B", message: "m2" },
      { file: "a.json", path: "/a", code: "B", message: "m2" },
      { file: "a.json", path: "/a", code: "A", message: "m2" },
      { file: "a.json", path: "/a", code: "A", message: "m1" },
      { path: "/b", code: "C", message: "m" },
    ]);
    assert.equal(sorted[0].path, "/b");
    assert.equal(sorted[1].message, "m1");
    assert.equal(isDirectExecution("", import.meta.url), false);
    assert.equal(isValidRelPath("design/a.png"), true);
    assert.equal(isValidRelPath("../a.png"), false);
    assert.equal(isValidRelPath("/abs.png"), false);
  });

  it("confines paths inside root, blocks escapes and dangling symlinks, and bounds JSON size/keys", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-root-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-out-"));
    try {
      const okFile = path.join(tmp, "ok.json");
      fs.writeFileSync(okFile, JSON.stringify({ hello: [1, { a: 2 }] }));
      assert.equal(confinePath(tmp, "ok.json"), fs.realpathSync(okFile));
      assert.equal(confinePath(tmp, okFile), fs.realpathSync(okFile));
      assert.equal(confinePath(tmp, "sub/new-file.json", { mustExist: false }), path.join(fs.realpathSync(tmp), "sub/new-file.json"));
      assert.throws(() => confinePath(tmp, ""), /PATH_OUTSIDE_ROOT|Invalid path/);
      assert.throws(() => confinePath(tmp, "missing.json", { mustExist: true }), /does not exist/);

      const outsideFile = path.join(outside, "secret.json");
      fs.writeFileSync(outsideFile, "{}");
      assert.throws(() => confinePath(tmp, outsideFile), /escapes root/);

      const linkOut = path.join(tmp, "link-out.json");
      fs.symlinkSync(outsideFile, linkOut);
      assert.throws(() => confinePath(tmp, linkOut), /escapes root/);

      const dangling = path.join(tmp, "dangling.json");
      fs.symlinkSync(path.join(outside, "nonexistent.json"), dangling);
      assert.throws(() => confinePath(tmp, dangling, { mustExist: false }), /Dangling symlink/);

      assert.deepEqual(readJsonBounded(okFile), { hello: [1, { a: 2 }] });

      const bigFile = path.join(tmp, "big.json");
      fs.writeFileSync(bigFile, " ".repeat(MAX_JSON_BYTES + 10));
      assert.throws(() => readJsonBounded(bigFile), /exceeds/);

      const badJson = path.join(tmp, "bad.json");
      fs.writeFileSync(badJson, "{bad");
      assert.throws(() => readJsonBounded(badJson), /Invalid JSON/);

      const protoJson = path.join(tmp, "proto.json");
      fs.writeFileSync(protoJson, '{"__proto__": {"polluted": true}}');
      assert.throws(() => readJsonBounded(protoJson), /Forbidden key/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
