import { normalizePluginName } from "../scripts/rendering/utils";
import { ManifestCache, ManifestPreDecode } from "../types/plugins";

export const STRINGS = {
  TDV_CENTERED: "table-data-value centered",
  SELECT_ITEMS: ".select-items",
  SELECT_SELECTED: ".select-selected",
  SELECT_HIDE: "select-hide",
  SELECT_ARROW_ACTIVE: "select-arrow-active",
  FAILED_TO_LOAD_TEMPLATE: "Failed to load template",
  DATA_SELECTED: "data-selected",
  PICKER_SELECT: "picker-select",
  MARKETPLACE_ORG: "ubiquity-os-marketplace",
};

const repoSegmentPattern = /^[A-Za-z0-9_.-]+$/;

function stripGitSuffix(repoSegment: string): string {
  if (repoSegment.endsWith(".git")) {
    return repoSegment.slice(0, -4);
  }
  return repoSegment;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === "/") {
    end -= 1;
  }
  return value.slice(0, end);
}

/**
 * Parses an `organization/repository` identifier (optionally containing `@ref`, `:workflow`,
 * or a GitHub URL) into its canonical `organization/repository` string.
 * Returns `null` for non-GitHub URLs (such as Cloudflare Worker or Deno Deploy URLs) or invalid values.
 */
export function parseOrganizationRepository(value?: string | null): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.includes("github.com/") || trimmed.includes("githubusercontent.com/")) {
    try {
      const parsedUrl = new URL(trimmed);
      const pathSegments = parsedUrl.pathname.split("/").filter(Boolean);
      if (pathSegments.length >= 2) {
        const owner = pathSegments[0];
        const repo = stripGitSuffix(pathSegments[1].split("@")[0]);
        if (repoSegmentPattern.test(owner) && repoSegmentPattern.test(repo)) {
          return `${owner}/${repo}`;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  if (trimmed.includes("://")) {
    return null;
  }

  const withoutHash = trimmed.split("#")[0];
  const withoutQuery = withoutHash.split("?")[0];
  const withoutRef = withoutQuery.split("@")[0];
  const withoutWorkflow = withoutRef.split(":")[0];
  const segments = withoutWorkflow.split("/").filter(Boolean);

  if (segments.length >= 2) {
    const owner = segments[0];
    const repo = stripGitSuffix(segments[1]);
    if (repoSegmentPattern.test(owner) && repoSegmentPattern.test(repo)) {
      return `${owner}/${repo}`;
    }
  }

  return null;
}

/**
 * Resolves a cached or selected plugin manifest entry to its canonical `organization/repository` string.
 */
export function resolvePluginRepository(
  entry?: Pick<ManifestPreDecode, "manifest" | "homepageUrl" | "repository"> | null,
  fallbackRepoName?: string
): string | null {
  const isExplicitlyDisabled = entry !== null && entry !== undefined && entry.repository === null && !entry.homepageUrl;
  if (isExplicitlyDisabled) {
    return null;
  }

  const fromRepository = parseOrganizationRepository(entry?.repository);
  if (fromRepository) {
    return fromRepository;
  }

  const fromHomepage = parseOrganizationRepository(entry?.homepageUrl);
  if (fromHomepage) {
    return fromHomepage;
  }

  const candidateNames = [fallbackRepoName, entry?.manifest?.name];
  for (const candidate of candidateNames) {
    if (!candidate || !candidate.trim()) {
      continue;
    }
    const parsedCandidate = parseOrganizationRepository(candidate);
    if (parsedCandidate) {
      return parsedCandidate;
    }
    const trimmedCandidate = candidate.trim();
    const repoSlug = repoSegmentPattern.test(trimmedCandidate) ? trimmedCandidate : normalizePluginName(trimmedCandidate);
    if (repoSlug) {
      return `${STRINGS.MARKETPLACE_ORG}/${repoSlug}`;
    }
  }

  return null;
}

function matchesWorkerHostname(configuredUrl: string, repoName: string): boolean {
  try {
    const parsedUrl = new URL(configuredUrl);
    const firstLabel = parsedUrl.hostname.split(".")[0].toLowerCase();
    const escapedRepo = repoName.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const workerLabelPattern = new RegExp(`^(?:ubiquity-os-)?${escapedRepo}(?:-(?:main|development|dev|prod|production|staging))?$`, "i");
    return workerLabelPattern.test(firstLabel);
  } catch {
    return false;
  }
}

/**
 * Checks whether an existing `plugin` entry in a YAML configuration refers to the same plugin
 * as `targetPlugin` (matching canonical `organization/repository`, `organization/repository@ref`,
 * or legacy worker deployment URLs).
 */
export function isMatchingPluginIdentifier(configuredPlugin: string, targetPlugin: string, manifestCache?: ManifestCache): boolean {
  const trimmedConfigured = configuredPlugin.trim();
  const trimmedTarget = targetPlugin.trim();
  if (!trimmedConfigured || !trimmedTarget) {
    return false;
  }

  if (trimmedConfigured.toLowerCase() === trimmedTarget.toLowerCase()) {
    return true;
  }

  const configuredOrgRepo = parseOrganizationRepository(trimmedConfigured);
  const targetOrgRepo = parseOrganizationRepository(trimmedTarget);

  if (configuredOrgRepo && targetOrgRepo) {
    return configuredOrgRepo.toLowerCase() === targetOrgRepo.toLowerCase();
  }

  if (!targetOrgRepo || !trimmedConfigured.includes("://")) {
    return false;
  }

  const targetRepoName = targetOrgRepo.split("/")[1];
  const normalizedConfiguredUrl = stripTrailingSlashes(trimmedConfigured).toLowerCase();

  if (manifestCache) {
    for (const key of Object.keys(manifestCache)) {
      const cacheEntry = manifestCache[key];
      const entryOrgRepo = resolvePluginRepository(cacheEntry, key);
      const isSameTarget = entryOrgRepo !== null && entryOrgRepo.toLowerCase() === targetOrgRepo.toLowerCase();
      if (isSameTarget && cacheEntry.homepageUrl) {
        const normalizedHomepage = stripTrailingSlashes(cacheEntry.homepageUrl.trim()).toLowerCase();
        if (normalizedHomepage === normalizedConfiguredUrl) {
          return true;
        }
      }
    }
  }

  return matchesWorkerHostname(trimmedConfigured, targetRepoName);
}

/**
 * For manifest URLs from GitHub, extracts just the repo name.
 * For all other URLs (workers, etc), returns the full URL.
 * This allows for flexible matching without assuming URL formats.
 */
export function extractPluginIdentifier(url: string): string {
  // For GitHub manifest URLs, extract just the repo name
  if (url.includes("github.com/") || url.includes("githubusercontent.com/")) {
    const parts = url.split("/");
    if (parts.length >= 5) {
      return parts[4].split("@")[0].split("?")[0]; // Get repo name without branch or query params
    }
  }

  // For all other URLs (workers, etc), use the full URL
  return url;
}
