import { existsSync, readFileSync } from "node:fs"
import { parse } from "jsonc-parser"

import { PLUGIN_ID } from "../constants"
import {
  discoverKitConfigFiles,
  globalConfigPath,
  globalOpencodePaths,
  opencodeConfigPaths,
  type Env,
} from "./discover"
import { loadKitConfig } from "./load"
import { deepMerge, isPlainObject } from "./merge"
import type { KitConfigFile } from "./types"

/** JSONC read options; mirrors the config loaders. */
const READ_OPTIONS = { allowTrailingComma: true, disallowComments: false } as const

/** A single config layer participating in effective resolution, ordered low → high. */
export interface ConfigLayer {
  /** Human-readable label naming where the layer came from. */
  label: string
  config: KitConfigFile
}

/**
 * True when two resolved values are equal for advisory comparisons.
 *
 * Order-insensitive for object keys (unlike a `JSON.stringify` comparison), so
 * a reordered settings object does not look like a change and trigger a
 * spurious "overridden by a higher-precedence layer" warning.
 */
export function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => valuesEqual(value, b[index]))
    )
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && valuesEqual(a[key], b[key]))
    )
  }
  return false
}

/** Labels a discovered config path as global or project for warning messages. */
function layerLabel(path: string, home: string, env: Env): string {
  return path === globalConfigPath(home, env)
    ? `global config ${path}`
    : `project config ${path}`
}

/**
 * Builds the ordered config layers used to compute a tool's effective state.
 *
 * Layers are the global kit config, then project kit configs (farthest →
 * nearest), then the caller-supplied plugin `options` layer (highest). Malformed
 * files are skipped by the loader, so a broken layer simply does not participate.
 */
export async function buildConfigLayers(
  cwd: string,
  home: string,
  env: Env = process.env,
  pluginOptions?: KitConfigFile,
): Promise<ConfigLayer[]> {
  const layers: ConfigLayer[] = []

  for (const path of discoverKitConfigFiles(cwd, home, env)) {
    const [config] = await loadKitConfig([path])
    if (config === undefined) continue
    layers.push({ label: layerLabel(path, home, env), config })
  }

  if (pluginOptions !== undefined) {
    layers.push({ label: "plugin options (opencode.json)", config: pluginOptions })
  }

  return layers
}

/**
 * Package name of a plugin entry, or `undefined` when it has none.
 *
 * Handles every spec OpenCode accepts: `"openkit"`,
 * `"openkit@git+https://…"`, `"@acme/openkit@1.2.0"`, `{ package: "openkit" }`,
 * and the legacy `["openkit", options]` tuple.
 */
export function pluginPackageName(entry: unknown): string | undefined {
  if (typeof entry === "string") {
    const separator = entry.indexOf("@", entry.startsWith("@") ? 1 : 0)
    return separator === -1 ? entry : entry.slice(0, separator)
  }
  if (Array.isArray(entry)) return pluginPackageName(entry[0])
  if (typeof entry === "object" && entry !== null && "package" in entry) {
    return pluginPackageName((entry as { package?: unknown }).package)
  }
  return undefined
}

/**
 * Extracts this plugin's options object from an `opencode.json` `plugins`
 * array entry, supporting both `{ package, options }` and legacy tuples.
 */
function pluginOptionsFrom(plugins: unknown): KitConfigFile | undefined {
  if (!Array.isArray(plugins)) return undefined

  let merged: KitConfigFile | undefined
  for (const entry of plugins) {
    let options: unknown
    if (Array.isArray(entry)) {
      if (pluginPackageName(entry) !== PLUGIN_ID) continue
      options = entry[1]
    } else if (typeof entry === "object" && entry !== null && "package" in entry) {
      if (pluginPackageName(entry) !== PLUGIN_ID) continue
      options = (entry as { options?: unknown }).options
    } else {
      continue
    }
    if (typeof options !== "object" || options === null || Array.isArray(options)) continue
    merged = deepMerge(merged ?? {}, options) as KitConfigFile
  }
  return merged
}

/**
 * Best-effort read of the `openkit` plugin options from the global and
 * project (`cwd`) OpenCode config (`opencode.json`/`opencode.jsonc`), lower
 * precedence first.
 *
 * The doctor script has no access to the live plugin context, so it re-reads
 * the plugin's `options` from disk to detect a layer that overrides a global
 * write.
 */
export function readPluginOptions(
  cwd: string,
  home: string,
  env: Env = process.env,
): KitConfigFile | undefined {
  const candidates = [...globalOpencodePaths(home, env), ...opencodeConfigPaths(cwd)]
  let merged: KitConfigFile | undefined

  for (const path of candidates) {
    if (!existsSync(path)) continue
    let parsed: { plugins?: unknown } | undefined
    try {
      parsed = parse(readFileSync(path, "utf8"), [], READ_OPTIONS) as
        | { plugins?: unknown }
        | undefined
    } catch {
      continue
    }
    const found = pluginOptionsFrom(parsed?.plugins)
    if (found !== undefined) merged = deepMerge(merged ?? {}, found) as KitConfigFile
  }

  return merged
}

