import { PLUGIN_VERSION } from "@/data/generated-plugin-version";

/**
 * Single source of truth for every Code Factory version label in the UI.
 * `PLUGIN_VERSION` is regenerated from `../plugin.json` by
 * `pnpm run sync:resources` (runs before every `dev` and `build`), so labels
 * follow plugin releases automatically. Never hardcode "Code Factory vX.Y".
 */
export function toShortVersion(version: string): string {
  const [major, minor] = version.split(/[.+-]/);
  return `${major || "0"}.${minor || "0"}`;
}

/** Full semver, e.g. "3.1.0". */
export const CODE_FACTORY_VERSION = PLUGIN_VERSION;
/** Major.minor, e.g. "3.1" — for prose and compact badges. */
export const CODE_FACTORY_SHORT_VERSION = toShortVersion(PLUGIN_VERSION);
/** Navbar / release label, e.g. "Code Factory v3.1.0". */
export const CODE_FACTORY_LABEL = `Code Factory v${CODE_FACTORY_VERSION}`;
/** Compact brand label, e.g. "Code Factory v3.1". */
export const CODE_FACTORY_SHORT_LABEL = `Code Factory v${CODE_FACTORY_SHORT_VERSION}`;
