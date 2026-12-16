import { describe, expect, it } from "@jest/globals";
import { resolvePluginRef } from "../static/utils/plugin-ref";

const FALLBACK_URL = "https://example.workers.dev";

describe("resolvePluginRef (issue #39 org/repo plugin refs)", () => {
  it("prefers the stored owner/repo ref over the homepage url", () => {
    expect(
      resolvePluginRef(
        { pluginRef: "ubiquity-os-marketplace/text-vector-embeddings" },
        "https://ubiquity-os-comment-vector-embeddings-development.ubiquity.workers.dev"
      )
    ).toBe("ubiquity-os-marketplace/text-vector-embeddings");
  });

  it("falls back to the homepage url for entries cached before pluginRef existed", () => {
    expect(resolvePluginRef({}, FALLBACK_URL)).toBe(FALLBACK_URL);
  });

  it("returns empty string when neither ref nor fallback exists", () => {
    expect(resolvePluginRef({}, null)).toBe("");
    expect(resolvePluginRef(undefined, undefined)).toBe("");
  });

  it("ignores a blank pluginRef", () => {
    expect(resolvePluginRef({ pluginRef: "  " }, FALLBACK_URL)).toBe(FALLBACK_URL);
  });
});
