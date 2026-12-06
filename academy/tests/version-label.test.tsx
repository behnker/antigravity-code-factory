import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GlassNavbar } from "@/components/GlassNavbar";
import { PLUGIN_VERSION } from "@/data/generated-plugin-version";
import {
  CODE_FACTORY_LABEL,
  CODE_FACTORY_SHORT_LABEL,
  CODE_FACTORY_SHORT_VERSION,
  CODE_FACTORY_VERSION,
  toShortVersion,
} from "@/lib/version";

const ACADEMY_ROOT = path.resolve(__dirname, "..");
const PLUGIN_JSON = path.resolve(ACADEMY_ROOT, "..", "plugin.json");

function listSourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(full);
    return /\.(tsx?|jsx?)$/.test(entry.name) ? [full] : [];
  });
}

describe("Code Factory version label (single source of truth)", () => {
  it("generated version matches ../plugin.json so labels follow releases", () => {
    if (!fs.existsSync(PLUGIN_JSON)) return; // deploy targets without the parent repo
    const plugin = JSON.parse(fs.readFileSync(PLUGIN_JSON, "utf8")) as { version: string };
    expect(
      PLUGIN_VERSION,
      "Run `pnpm run sync:resources` to regenerate src/data/generated-plugin-version.ts",
    ).toBe(plugin.version);
  });

  it("derives full and short labels from the plugin version", () => {
    expect(PLUGIN_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(CODE_FACTORY_VERSION).toBe(PLUGIN_VERSION);
    expect(CODE_FACTORY_LABEL).toBe(`Code Factory v${PLUGIN_VERSION}`);
    expect(CODE_FACTORY_SHORT_LABEL).toBe(`Code Factory v${CODE_FACTORY_SHORT_VERSION}`);
  });

  it("toShortVersion handles release, prerelease, build and malformed input", () => {
    expect(toShortVersion("3.1.0")).toBe("3.1");
    expect(toShortVersion("4.0.0-beta.2")).toBe("4.0");
    expect(toShortVersion("10.12.3+build.7")).toBe("10.12");
    expect(toShortVersion("")).toBe("0.0");
    expect(toShortVersion("5")).toBe("5.0");
  });

  it("navbar renders the live plugin version label", () => {
    render(
      <GlassNavbar
        completionPercent={0}
        completedCount={0}
        totalStepCount={62}
        harnessMode="raw"
        onChangeHarnessMode={() => {}}
        onOpenProgressModal={() => {}}
      />,
    );
    expect(screen.getAllByText(CODE_FACTORY_LABEL).length).toBeGreaterThan(0);
  });

  it("no UI source hardcodes a 'Code Factory vX.Y' label", () => {
    const offenders = ["src/components", "src/app"]
      .flatMap((d) => listSourceFiles(path.join(ACADEMY_ROOT, d)))
      .filter((file) => /Code\s+Factory\s+v\d/.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(ACADEMY_ROOT, file));
    expect(offenders, "Use CODE_FACTORY_LABEL / CODE_FACTORY_SHORT_LABEL from @/lib/version").toEqual([]);
  });
});
