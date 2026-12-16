import type { ManifestPreDecode } from "../types/plugins";

/**
 * Plugin reference to write into configs (issue #39): the stored
 * `owner/repo` ref wins; entries cached before it existed fall back
 * to their homepage url. Kept in this leaf module so browser bundles
 * do not pull in server-side kernel code.
 */
export function resolvePluginRef(entry: Pick<ManifestPreDecode, "pluginRef"> | undefined, fallback?: string | null): string {
  const ref = entry?.pluginRef?.trim();
  if (ref) {
    return ref;
  }
  return fallback ?? "";
}
