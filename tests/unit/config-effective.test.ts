import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pluginPackageName, readPluginOptions } from "../../src/config/effective"

function globalConfig(plugins: unknown[]): string {
  const home = mkdtempSync(join(tmpdir(), "openkit-effective-"))
  const dir = join(home, ".config", "opencode")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "opencode.json"), JSON.stringify({ plugins }))
  return home
}

test("pluginPackageName extracts package names across entry forms", () => {
  expect(pluginPackageName("openkit")).toBe("openkit")
  expect(pluginPackageName("openkit@git+https://example.com/openkit.git")).toBe("openkit")
  expect(pluginPackageName("@acme/openkit@1.2.0")).toBe("@acme/openkit")
  expect(pluginPackageName({ package: "openkit", options: {} })).toBe("openkit")
  expect(pluginPackageName(["openkit", {}])).toBe("openkit")
  expect(pluginPackageName(42)).toBeUndefined()
})

test("readPluginOptions merges openkit options and ignores other entries", () => {
  const home = globalConfig([
    { package: "openkit", options: { tools: { a: { enabled: true } } } },
    { package: "other", options: { tools: { b: { enabled: true } } } },
    { package: "openkit", options: 42 },
    { package: "openkit" },
    ["openkit@git+https://example.com/openkit.git", { tools: { a: { settings: { x: 1 } }, c: { enabled: false } } }],
  ])
  expect(readPluginOptions(home, home, {})).toEqual({
    tools: { a: { enabled: true, settings: { x: 1 } }, c: { enabled: false } },
  })
})

test("readPluginOptions returns undefined when no openkit entry has options", () => {
  const home = globalConfig(["openkit", { package: "other", options: { a: 1 } }])
  expect(readPluginOptions(home, home, {})).toBeUndefined()
})
