import { Manifest } from "@ubiquity-os/ubiquity-os-kernel";

type PluginConfig = {
  plugins: Plugin[];
};

interface Plugin {
  uses: Uses[];
}

interface Uses {
  plugin: string;
  with: Record<string, unknown>;
}

interface ManifestPreDecode {
  manifest: Manifest;
  homepageUrl?: string | null;
  pluginRef?: string;
  error?: string;
  readme?: string;
}

/**
 * Plugin reference to write into configs (issue #39): the stored
 * `owner/repo` ref wins; entries cached before it existed fall back
 * to their homepage url.
 */
export function resolvePluginRef(entry: Pick<ManifestPreDecode, "pluginRef"> | undefined, fallback?: string | null): string {
  const ref = entry?.pluginRef?.trim();
  if (ref) {
    return ref;
  }
  return fallback ?? "";
}

type ManifestCache = Record<string, ManifestPreDecode>;

export { ManifestCache, PluginConfig, Plugin, Uses, ManifestPreDecode, Manifest };
