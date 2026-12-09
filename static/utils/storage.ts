import { ManifestCache } from "../types/plugins";

export function getManifestCache(): ManifestCache {
  if (typeof localStorage === "undefined") {
    return {};
  }
  return JSON.parse(localStorage.getItem("manifestCache") || "{}");
}
