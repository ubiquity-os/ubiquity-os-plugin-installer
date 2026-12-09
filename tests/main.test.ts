import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { drop } from "@mswjs/data";
import { Octokit } from "@octokit/rest";
import YAML from "yaml";
import minimalPredefinedConfig from "../static/minimal-predefined.json";
import { ConfigParser } from "../static/scripts/config-parser";
import { ManifestFetcher } from "../static/scripts/fetch-manifest";
import { ManifestRenderer } from "../static/scripts/render-manifest";
import { renderPluginSelector } from "../static/scripts/rendering/plugin-select";
import { writeNewConfig } from "../static/scripts/rendering/write-add-remove";
import { ManifestCache, ManifestPreDecode, PluginConfig } from "../static/types/plugins";
import { isMatchingPluginIdentifier, parseOrganizationRepository, resolvePluginRepository } from "../static/utils/strings";
import { db } from "./__mocks__/db";
import { server } from "./__mocks__/node";
import usersGet from "./__mocks__/users-get.json";

const marketplacePrefix = "ubiquity-os-marketplace";
const vectorPluginName = "text-vector-embeddings";
const vectorPluginRepo = `${marketplacePrefix}/${vectorPluginName}`;
const vectorPluginDescription = "Vector embeddings";
const legacyVectorWorkerUrl = "https://ubiquity-os-comment-vector-embeddings-development.ubiquity.workers.dev";
const startStopPluginName = "command-start-stop";
const startStopPluginRepo = `${marketplacePrefix}/${startStopPluginName}`;
const legacyStartStopWorkerUrl = "https://ubiquity-os-command-start-stop-development.ubiquity.workers.dev";
const rewardsPluginName = "text-conversation-rewards";
const rewardsPluginRepo = `${marketplacePrefix}/${rewardsPluginName}`;
const legacyRewardsRef = `${rewardsPluginRepo}@development`;
const pricingPluginName = "daemon-pricing";
const pricingPluginRepo = `${marketplacePrefix}/${pricingPluginName}`;
const brokenPluginName = "broken-plugin";
const selectedManifestStorageKey = "selectedPluginManifest";
const manifestCacheStorageKey = "manifestCache";

class MemoryStorage implements Storage {
  private _store = new Map<string, string>();

  get length(): number {
    return this._store.size;
  }

  clear(): void {
    this._store.clear();
  }

  getItem(key: string): string | null {
    return this._store.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this._store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this._store.delete(key);
  }

  setItem(key: string, value: string): void {
    this._store.set(key, value);
  }
}

interface FakeDomElement {
  tagName: string;
  textContent: string | null;
  innerHTML: string | null;
  style: Record<string, string>;
  children: FakeDomElement[];
  listeners: Record<string, Array<(event: { stopPropagation: () => void }) => void>>;
  classList: {
    add: jest.Mock;
    remove: jest.Mock;
    toggle: jest.Mock;
  };
  appendChild: (child: FakeDomElement) => FakeDomElement;
  addEventListener: (eventName: string, callback: (event: { stopPropagation: () => void }) => void) => void;
  removeEventListener: jest.Mock;
  setAttribute: jest.Mock;
  getAttribute: jest.Mock;
  remove: jest.Mock;
}

function createFakeElement(tagName = "div"): FakeDomElement {
  const children: FakeDomElement[] = [];
  const listeners: Record<string, Array<(event: { stopPropagation: () => void }) => void>> = {};
  const element: FakeDomElement = {
    tagName: tagName.toUpperCase(),
    textContent: null,
    innerHTML: null,
    style: {},
    children,
    listeners,
    classList: {
      add: jest.fn(),
      remove: jest.fn(),
      toggle: jest.fn(),
    },
    appendChild(child: FakeDomElement) {
      children.push(child);
      return child;
    },
    addEventListener(eventName: string, callback: (event: { stopPropagation: () => void }) => void) {
      listeners[eventName] ??= [];
      listeners[eventName].push(callback);
    },
    removeEventListener: jest.fn(),
    setAttribute: jest.fn(),
    getAttribute: jest.fn(() => null),
    remove: jest.fn(),
  };
  return element;
}

function createFakeDomEnvironment(): FakeDomElement {
  const guiTitle = createFakeElement("h2");
  const bodyElement = createFakeElement("body");

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: {
      body: bodyElement,
      createElement: jest.fn((tag: string) => createFakeElement(tag)),
      querySelector: jest.fn((selector: string) => {
        if (selector === "#manifest-gui-title") {
          return guiTitle;
        }
        return null;
      }),
      querySelectorAll: jest.fn(() => []),
      getElementById: jest.fn(() => createFakeElement("button")),
    },
  });

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
    },
  });

  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    writable: true,
    value: (callback: () => void) => {
      callback();
      return 0;
    },
  });

  return guiTitle;
}

beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  jest.restoreAllMocks();
});
afterAll(() => server.close());

describe("Plugin organization/repository configuration tests", () => {
  let memoryStorage: MemoryStorage;

  beforeEach(() => {
    drop(db);
    for (const item of usersGet) {
      db.users.create(item);
    }
    memoryStorage = new MemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: memoryStorage,
    });
    createFakeDomEnvironment();
  });

  describe("parseOrganizationRepository and resolvePluginRepository", () => {
    it("parses canonical organization/repository identifiers and strips refs or workflows", () => {
      expect(parseOrganizationRepository(vectorPluginRepo)).toBe(vectorPluginRepo);
      expect(parseOrganizationRepository(legacyRewardsRef)).toBe(rewardsPluginRepo);
      expect(parseOrganizationRepository(`${marketplacePrefix}/command-wallet:compute.yml@main`)).toBe(`${marketplacePrefix}/command-wallet`);
      expect(parseOrganizationRepository(`https://github.com/${pricingPluginRepo}.git`)).toBe(pricingPluginRepo);
    });

    it("returns null from parseOrganizationRepository for worker deployment URLs", () => {
      expect(parseOrganizationRepository(legacyVectorWorkerUrl)).toBeNull();
      expect(parseOrganizationRepository("https://command-start-stop-main.deno.dev")).toBeNull();
      expect(parseOrganizationRepository(null)).toBeNull();
    });

    it("resolves worker and legacy manifest cache entries to organization/repository", () => {
      const freshEntry: ManifestPreDecode = {
        manifest: {
          name: vectorPluginName,
          description: vectorPluginDescription,
        } as ManifestPreDecode["manifest"],
        homepageUrl: legacyVectorWorkerUrl,
        repository: vectorPluginRepo,
      };
      expect(resolvePluginRepository(freshEntry)).toBe(vectorPluginRepo);

      const legacyEntryWithoutRepository: ManifestPreDecode = {
        manifest: {
          name: vectorPluginName,
          description: vectorPluginDescription,
        } as ManifestPreDecode["manifest"],
        homepageUrl: legacyVectorWorkerUrl,
      };
      expect(resolvePluginRepository(legacyEntryWithoutRepository)).toBe(vectorPluginRepo);

      const invalidDisabledEntry: ManifestPreDecode = {
        manifest: {
          name: brokenPluginName,
          description: "Broken plugin",
        } as ManifestPreDecode["manifest"],
        homepageUrl: null,
        repository: null,
      };
      expect(resolvePluginRepository(invalidDisabledEntry, brokenPluginName)).toBeNull();
    });

    it("matches canonical org/repo against @ref and legacy worker URLs without false positives", () => {
      const cache: ManifestCache = {
        [vectorPluginName]: {
          manifest: {
            name: vectorPluginName,
            description: vectorPluginDescription,
          } as ManifestPreDecode["manifest"],
          homepageUrl: legacyVectorWorkerUrl,
          repository: vectorPluginRepo,
        },
      };

      expect(isMatchingPluginIdentifier(legacyVectorWorkerUrl, vectorPluginRepo, cache)).toBe(true);
      expect(isMatchingPluginIdentifier(legacyStartStopWorkerUrl, startStopPluginRepo, cache)).toBe(true);
      expect(isMatchingPluginIdentifier(legacyRewardsRef, rewardsPluginRepo, cache)).toBe(true);
      expect(isMatchingPluginIdentifier(legacyStartStopWorkerUrl, `${marketplacePrefix}/command-start`, cache)).toBe(false);
      expect(isMatchingPluginIdentifier(`custom-org/${vectorPluginName}`, vectorPluginRepo, cache)).toBe(false);
    });
  });

  describe("ManifestFetcher marketplace discovery", () => {
    it("stores organization/repository for both worker and action plugins while rejecting malformed homepage URLs", async () => {
      const readmeBody = "# Plugin Readme";
      const mockOctokit = {
        repos: {
          listForOrg: jest.fn(async () => ({
            data: [
              { name: vectorPluginName, full_name: vectorPluginRepo },
              { name: pricingPluginName, full_name: pricingPluginRepo },
              { name: ".github", full_name: `${marketplacePrefix}/.github` },
              { name: brokenPluginName, full_name: `${marketplacePrefix}/${brokenPluginName}` },
            ],
          })),
          getContent: jest.fn(async () => ({
            data: { content: btoa(readmeBody) },
          })),
        },
      } as unknown as Octokit;

      const fetcher = new ManifestFetcher(["ubiquity-os"], mockOctokit);
      jest.spyOn(fetcher, "fetchPluginReadme").mockResolvedValue(readmeBody);
      jest.spyOn(fetcher, "fetchPluginManifest").mockImplementation(async (url: string) => {
        if (url.includes(`/${vectorPluginName}/`)) {
          return {
            name: vectorPluginName,
            description: vectorPluginDescription,
            homepage_url: legacyVectorWorkerUrl,
          };
        }
        if (url.includes(`/${pricingPluginName}/`)) {
          return {
            name: pricingPluginName,
            description: "Action plugin without homepage_url",
          };
        }
        if (url.includes(`/${brokenPluginName}/`)) {
          return {
            name: brokenPluginName,
            description: "Plugin with invalid homepage_url",
            homepage_url: "https://malicious.example.org",
          };
        }
        return { actionUrl: url, error: "Not Found" };
      });

      const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
      const cache = await fetcher.fetchMarketplaceManifests();
      consoleErrorSpy.mockRestore();

      expect(cache[".github"]).toBeUndefined();
      expect(cache[vectorPluginName].repository).toBe(vectorPluginRepo);
      expect(cache[pricingPluginName].repository).toBe(pricingPluginRepo);
      expect(cache[brokenPluginName].repository).toBeNull();
      expect(cache[brokenPluginName].homepageUrl).toBeNull();
    });
  });

  describe("ConfigParser, renderPluginSelector, and writeNewConfig YAML generation", () => {
    it("always writes organization/repository in writeNewConfig even when manifest homepageUrl is a worker URL", () => {
      const selectedEntry: ManifestPreDecode = {
        manifest: {
          name: vectorPluginName,
          description: vectorPluginDescription,
          configuration: {
            type: "object",
            properties: {},
          },
        } as unknown as ManifestPreDecode["manifest"],
        homepageUrl: legacyVectorWorkerUrl,
        repository: vectorPluginRepo,
      };

      localStorage.setItem(selectedManifestStorageKey, JSON.stringify(selectedEntry));

      const configParser = new ConfigParser();
      configParser.writeBlankConfig();

      const fakeRenderer = {
        configParser,
      } as unknown as ManifestRenderer;

      writeNewConfig(fakeRenderer, "add");

      const parsed = YAML.parse(String(configParser.newConfigYml)) as PluginConfig;
      expect(parsed.plugins).toHaveLength(1);
      expect(parsed.plugins[0].uses[0].plugin).toBe(vectorPluginRepo);
    });

    it("upgrades existing legacy worker URLs and @ref entries in place to organization/repository without duplicates", () => {
      const cache: ManifestCache = {
        [vectorPluginName]: {
          manifest: {
            name: vectorPluginName,
            description: vectorPluginDescription,
          } as ManifestPreDecode["manifest"],
          homepageUrl: legacyVectorWorkerUrl,
          repository: vectorPluginRepo,
        },
      };
      localStorage.setItem(manifestCacheStorageKey, JSON.stringify(cache));

      const parser = new ConfigParser();
      const initialConfig: PluginConfig = {
        plugins: [
          {
            uses: [
              {
                plugin: legacyVectorWorkerUrl,
                with: { similarityThreshold: 0.75 },
              },
            ],
          },
          {
            uses: [
              {
                plugin: legacyRewardsRef,
                with: { evmNetworkId: 100 },
              },
            ],
          },
        ],
      };
      parser.repoConfig = YAML.stringify(initialConfig);

      parser.addPlugin({
        uses: [
          {
            plugin: vectorPluginRepo,
            with: { similarityThreshold: 0.9 },
          },
        ],
      });

      parser.addPlugin({
        uses: [
          {
            plugin: rewardsPluginRepo,
            with: { evmNetworkId: 1 },
          },
        ],
      });

      const updated = YAML.parse(String(parser.newConfigYml)) as PluginConfig;
      expect(updated.plugins).toHaveLength(2);
      expect(updated.plugins[0].uses[0].plugin).toBe(vectorPluginRepo);
      expect(updated.plugins[0].uses[0].with).toEqual({ similarityThreshold: 0.9 });
      expect(updated.plugins[1].uses[0].plugin).toBe(rewardsPluginRepo);
      expect(updated.plugins[1].uses[0].with).toEqual({ evmNetworkId: 1 });

      parser.removePlugin({
        uses: [
          {
            plugin: vectorPluginRepo,
            with: {},
          },
        ],
      });

      const afterRemove = YAML.parse(String(parser.newConfigYml)) as PluginConfig;
      expect(afterRemove.plugins).toHaveLength(1);
      expect(afterRemove.plugins[0].uses[0].plugin).toBe(rewardsPluginRepo);
    });

    it("marks legacy worker-installed plugins as installed in renderPluginSelector and disables invalid plugins", () => {
      const cache: ManifestCache = {
        [vectorPluginName]: {
          manifest: {
            name: vectorPluginName,
            description: vectorPluginDescription,
            configuration: {
              type: "object",
              properties: {},
            },
          } as unknown as ManifestPreDecode["manifest"],
          homepageUrl: legacyVectorWorkerUrl,
          repository: vectorPluginRepo,
        },
        [brokenPluginName]: {
          manifest: {
            name: brokenPluginName,
            description: "Broken",
          } as ManifestPreDecode["manifest"],
          homepageUrl: null,
          repository: null,
        },
      };
      localStorage.setItem(manifestCacheStorageKey, JSON.stringify(cache));

      const parser = new ConfigParser();
      parser.repoConfig = YAML.stringify({
        plugins: [
          {
            uses: [
              {
                plugin: legacyVectorWorkerUrl,
                with: { similarityThreshold: 0.8 },
              },
            ],
          },
        ],
      });

      const guiBody = createFakeElement("tbody");
      const fakeRenderer = {
        currentStep: "repoSelector",
        backButton: createFakeElement("button"),
        manifestGuiBody: guiBody,
        configParser: parser,
      } as unknown as ManifestRenderer;

      const consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
      renderPluginSelector(fakeRenderer);
      consoleLogSpy.mockRestore();

      const customSelect = guiBody.children[0].children[0].children[0];
      const selectItems = customSelect.children[1];
      expect(selectItems.children).toHaveLength(2);
      expect(selectItems.children[0].children[1].textContent).toBe("🟢");
      expect(selectItems.children[1].style.pointerEvents).toBe("none");
    });

    it("uses organization/repository for all plugins in minimal-predefined.json", () => {
      const entries = Object.entries(minimalPredefinedConfig);
      const yamlBlocks = entries.map(([, entry]) => `\n  ${entry.yamlConfig}`).join("\n");
      const assembledYaml = `plugins:${yamlBlocks}`;
      const parsedMinimal = YAML.parse(assembledYaml) as PluginConfig;

      expect(parsedMinimal.plugins).toHaveLength(entries.length);
      entries.forEach(([pluginKey], index) => {
        expect(parsedMinimal.plugins[index].uses[0].plugin).toBe(`${marketplacePrefix}/${pluginKey}`);
      });
    });
  });
});
