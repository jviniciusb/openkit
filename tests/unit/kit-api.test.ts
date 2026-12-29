import { expect, test } from "bun:test"
import { createKitApi } from "../../src/core/kit-api"
import { createFakeContext } from "../../src/core/testing"

test("on forwards opts to session.hook", async () => {
  const { ctx, calls } = createFakeContext()
  const kit = createKitApi("t", ctx, "0.0.0")
  await kit.on("context", () => {}, { providerID: "openai" })
  expect(calls.hookOpts).toEqual([{ providerID: "openai" }])
})

test("toolHook registers an execute.before hook", async () => {
  const { ctx, calls } = createFakeContext()
  const kit = createKitApi("t", ctx, "0.0.0")
  await kit.toolHook("execute.before", () => {})
  expect(calls.toolHook).toEqual(["execute.before"])
})

test("fake storage exposes scan", async () => {
  const { ctx } = createFakeContext()
  expect(await ctx.storage.scan({ prefix: "" })).toEqual({ entries: [] })
})

test("fake records every hook opts value in order", async () => {
  const { ctx, calls } = createFakeContext()
  await ctx.session.hook("context", () => {}, { providerID: "openai" })
  await ctx.session.hook("event", () => {})
  expect(calls.hookOpts).toEqual([{ providerID: "openai" }, undefined])
})

test("fake prompt recorder records and delegates to the supplied function", async () => {
  const seen: string[] = []
  const { ctx, calls } = createFakeContext({ prompt: (input) => { seen.push(input.text) } })
  await ctx.session.prompt!({ sessionID: "s1", text: "hi" })
  expect(calls.prompt).toEqual([{ sessionID: "s1", text: "hi" }])
  expect(seen).toEqual(["hi"])
})

test("fake prompt stays undefined by default and when false", () => {
  expect(createFakeContext().ctx.session.prompt).toBeUndefined()
  expect(createFakeContext({ prompt: false }).ctx.session.prompt).toBeUndefined()
})

test("fake merges arbitrary options and keeps home", () => {
  const { ctx } = createFakeContext({ options: { tools: { a: { enabled: true } } }, home: "/h" })
  expect(ctx.options).toEqual({ tools: { a: { enabled: true } }, home: "/h" })
})

test("tool namespaces always carry a description", async () => {
  const seen: Array<{ name: string; description: string }> = []
  const { ctx } = createFakeContext()
  const withEditor = {
    ...ctx,
    tool: {
      transform: async (callback: (editor: any) => void) => {
        callback({ namespace: (namespace: any) => seen.push(namespace), add: () => {} })
        return { dispose() {} }
      },
      hook: async () => ({ dispose() {} }),
    },
  }
  const kit = createKitApi("t", withEditor, "0.0.0")
  await kit.tool({ name: "hello" })
  await kit.tool({ name: "greet", description: "Greet" })
  expect(seen).toEqual([
    { name: "t", description: "t" },
    { name: "t", description: "Greet" },
  ])
})

test("tool definitions forward host options such as codemode", async () => {
  const added: unknown[] = []
  const { ctx } = createFakeContext()
  const withEditor = {
    ...ctx,
    tool: {
      transform: async (callback: (editor: any) => void) => {
        callback({ namespace: () => {}, add: (definition: unknown) => added.push(definition) })
        return { dispose() {} }
      },
      hook: async () => ({ dispose() {} }),
    },
  }
  const kit = createKitApi("t", withEditor, "0.0.0")
  await kit.tool({ name: "hello", options: { codemode: true } })
  expect(added).toEqual([{ name: "hello", options: { codemode: true } }])
})

test("commands and skills add their definition without a namespace call", async () => {
  const added: unknown[] = []
  // V2 dropped `namespace()` from these editors; calling it would throw here.
  const commandEditor = { add: (definition: unknown) => added.push(definition) }
  const skillEditor = { get: () => undefined, add: (definition: unknown) => added.push(definition) }
  const { ctx } = createFakeContext()
  const withEditors = {
    ...ctx,
    command: {
      transform: async (callback: (editor: any) => void) => {
        callback(commandEditor)
        return { dispose() {} }
      },
    },
    skill: {
      transform: async (callback: (editor: any) => void) => {
        callback(skillEditor)
        return { dispose() {} }
      },
    },
  }
  const kit = createKitApi("t", withEditors, "0.0.0")
  await kit.command({ name: "kit" })
  await kit.skill({ id: "s", name: "S", path: "/tmp/SKILL.md", content: "body" })
  expect(added).toEqual([
    { name: "kit" },
    { id: "s", name: "S", path: "/tmp/SKILL.md", content: "body" },
  ])
})

test("kit.skill leaves an existing skill with the same id in place", async () => {
  const added: unknown[] = []
  const { ctx } = createFakeContext()
  const withEditor = {
    ...ctx,
    skill: {
      transform: async (callback: (editor: any) => void) => {
        callback({
          get: (id: string) => (id === "s" ? { id } : undefined),
          add: (definition: unknown) => added.push(definition),
        })
        return { dispose() {} }
      },
    },
  }
  const kit = createKitApi("t", withEditor, "0.0.0")
  await kit.skill({ id: "s", name: "S", path: "/tmp/SKILL.md", content: "body" })
  expect(added).toEqual([])
})
