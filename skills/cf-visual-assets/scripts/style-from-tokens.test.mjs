import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildStyleFromTokens,
  loadStyleFromTokensFile,
  parseArgs,
  runCli,
} from "./style-from-tokens.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

function sampleTokens(overrides = {}) {
  return {
    primitive: {
      color: {
        sand: { 50: { $value: "#FAF2E6", $type: "color" } },
        pine: { 600: { $value: "#0F5E57", $type: "color" }, 300: { $value: "#6EE7D8", $type: "color" } },
        terracotta: { 600: { $value: "#B8492A", $type: "color" } },
        espresso: { 900: { $value: "#211916", $type: "color" }, 950: { $value: "#140F0D", $type: "color" } },
      },
    },
    semantic: {
      color: {
        background: { $value: "{primitive.color.sand.50}", $type: "color" },
        primary: { $value: "{primitive.color.pine.600}", $type: "color" },
        accent: { $value: "{primitive.color.terracotta.600}", $type: "color" },
        foreground: { $value: "{primitive.color.espresso.900}", $type: "color" },
      },
    },
    dark: {
      semantic: {
        color: {
          background: { $value: "{primitive.color.espresso.950}", $type: "color" },
          primary: { $value: "{primitive.color.pine.300}", $type: "color" },
          foreground: { $value: "{primitive.color.sand.50}", $type: "color" },
        },
      },
    },
    component: {
      imagery: {
        mood: { $value: "warm editorial Mediterranean clarity" },
        materials: { $value: "honed travertine, brushed brass" },
        lighting: { $value: "diffused north window daylight." },
      },
    },
    ...overrides,
  };
}

describe("style-from-tokens buildStyleFromTokens", () => {
  it("resolves semantic color aliases and component.imagery in light and dark modes", () => {
    const light = buildStyleFromTokens(sampleTokens(), { mode: "light" });
    assert.equal(
      light.sentence,
      "Color palette anchored on background #FAF2E6, primary #0F5E57, accent #B8492A, foreground #211916; mood: warm editorial Mediterranean clarity; materials: honed travertine, brushed brass; lighting: diffused north window daylight."
    );
    assert.ok(light.sentence.length <= 300);

    const dark = buildStyleFromTokens(sampleTokens(), { mode: "dark" });
    assert.ok(dark.sentence.includes("background #140F0D"));
    assert.ok(dark.sentence.includes("primary #6EE7D8"));
    // accent falls back to light semantic when absent in dark.semantic
    assert.ok(dark.sentence.includes("accent #B8492A"));
    assert.ok(dark.sentence.includes("foreground #FAF2E6"));
  });

  it("supports flat semantic.{key}, array imagery materials, imagery-only tokens, and skips missing keys", () => {
    const flat = buildStyleFromTokens({
      semantic: {
        background: { $value: "#FFFFFF" },
        primary: "#112233",
      },
      component: {
        imagery: {
          materials: ["matte stoneware", "raw linen"],
        },
      },
    });
    assert.equal(flat.sentence, "Color palette anchored on background #FFFFFF, primary #112233; materials: matte stoneware, raw linen.");

    const imageryOnly = buildStyleFromTokens({
      component: {
        imagery: {
          mood: { $value: "serene architectural calm" },
          lighting: { $value: "soft overcast skylight" },
        },
      },
    });
    assert.equal(imageryOnly.sentence, "Mood: serene architectural calm; lighting: soft overcast skylight.");
  });

  it("truncates deterministically at segment boundary to stay <= 300 chars", () => {
    const longTokens = sampleTokens({
      component: {
        imagery: {
          mood: { $value: "calm minimalist architectural gallery atmosphere with rich warmth" },
          materials: { $value: "honed limestone, matte ceramic stoneware, brushed bronze, woven Belgian linen, smoked oak" },
          lighting: { $value: "soft raking afternoon sunlight filtered through tall clerestory architectural louvers across plaster walls" },
        },
      },
    });
    const res = buildStyleFromTokens(longTokens);
    assert.ok(res.sentence.length <= 300, `length was ${res.sentence.length}`);
    assert.ok(res.sentence.endsWith("."));
    assert.ok(!res.sentence.endsWith(".."));
    assert.ok(!res.sentence.includes("lighting:"));
  });

  it("throws NO_STYLE_TOKENS when zero usable keys exist and CONFIG_ERROR on non-object", () => {
    assert.throws(() => buildStyleFromTokens({ semantic: {}, component: {} }), (err) => err.code === "NO_STYLE_TOKENS");
    assert.throws(() => buildStyleFromTokens(null), (err) => err.code === "CONFIG_ERROR");
  });

  it("works directly against cf-design-tokens template tokens.template.json", () => {
    const res = loadStyleFromTokensFile("skills/cf-design-tokens/resources/tokens.template.json", {
      rootDir: REPO_ROOT,
      mode: "light",
    });
    assert.ok(res.sentence.startsWith("Color palette anchored on background #F4F6F8"));
    assert.equal(res.colors.primary, "#2B4FD8");
  });
});

describe("style-from-tokens CLI & error codes", () => {
  it("handles parseArgs, --help, missing flags, unknown flags, invalid mode, missing file, and path escapes", () => {
    assert.deepEqual(parseArgs(["--tokens", "t.json", "--mode", "dark", "--json"]).mode, "dark");
    assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
    assert.throws(() => parseArgs(["--tokens"]), /Missing value/);
    assert.throws(() => parseArgs(["--tokens", "t.json", "--mode", "sepia"]), /Invalid --mode/);

    assert.equal(runCli(["--help"]).exitCode, 0);
    assert.equal(runCli([]).exitCode, 2);
    assert.equal(runCli(["--unknown"]).exitCode, 2);
    assert.equal(runCli(["--tokens", "t.json", "--root", "/nonexistent-cf-va-root"]).exitCode, 2);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-sft-"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cf-va-sft-out-"));
    try {
      const validFile = path.join(tmp, "tokens.json");
      fs.writeFileSync(validFile, JSON.stringify(sampleTokens()), "utf8");

      const okPlain = runCli(["--tokens", "tokens.json", "--root", tmp]);
      assert.equal(okPlain.exitCode, 0);
      assert.ok(okPlain.stdout.startsWith("Color palette anchored on "));

      const okJson = runCli(["--tokens", "tokens.json", "--mode", "dark", "--root", tmp, "--json"]);
      assert.equal(okJson.exitCode, 0);
      assert.equal(JSON.parse(okJson.stdout).mode, "dark");

      const missing = runCli(["--tokens", "missing.json", "--root", tmp, "--json"]);
      assert.equal(missing.exitCode, 2);
      assert.equal(JSON.parse(missing.stdout).code, "TOKENS_NOT_FOUND");

      const emptyFile = path.join(tmp, "empty.json");
      fs.writeFileSync(emptyFile, JSON.stringify({ primitive: {} }), "utf8");
      const noTokens = runCli(["--tokens", "empty.json", "--root", tmp, "--json"]);
      assert.equal(noTokens.exitCode, 1);
      assert.equal(JSON.parse(noTokens.stdout).code, "NO_STYLE_TOKENS");

      const outsideFile = path.join(outside, "escape.json");
      fs.writeFileSync(outsideFile, JSON.stringify(sampleTokens()), "utf8");
      const escaped = runCli(["--tokens", outsideFile, "--root", tmp, "--json"]);
      assert.equal(escaped.exitCode, 2);
      assert.equal(JSON.parse(escaped.stdout).code, "PATH_OUTSIDE_ROOT");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
