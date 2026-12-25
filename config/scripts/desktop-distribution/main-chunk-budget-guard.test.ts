import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMainChunkBudgetGuardPlugin } from '../../build-plugins/main-chunk-budget-guard'
import {
  AGENT_SESSION_STARTUP_RPC_ROOT_SUFFIXES,
  ORCHESTRATION_DB_ROOT_SUFFIXES,
  PACKED_BACKEND_AGENT_SESSION_CHUNK,
  PACKED_BACKEND_ORCHESTRATION_DB_CHUNK
} from '../../build-plugins/main-chunk-classification-rules'

const PROFILE_INDEX_STORE_ENTRY = 'orca-profiles/profile-index-store'
const PROFILE_INDEX_STORE_BUDGET_BYTES = 2400 * 1024
const TERMINAL_RPC_CHUNK = 'packed-backend-lazy-terminal-rpc'
const TERMINAL_RPC_ROOT_SUFFIXES = [
  '/src/main/runtime/rpc/methods/terminal/terminal.ts',
  '/src/main/runtime/terminal/query/runtime-terminal-list.ts'
]
const BROWSER_HUB_MODULE_SUFFIXES = [
  '/src/main/browser/guest-lifecycle/manager/browser-manager.ts',
  '/src/main/browser/sessions/profiles/browser-session-registry.ts',
  '/src/main/browser/sessions/browser-session-startup.ts',
  '/src/main/ipc/browser/browser.ts'
]
const SHARED_CLI_STARTUP_CHUNK = 'chunks/node-cli-startup.js'

type SyntheticChunk = {
  type: 'chunk'
  fileName: string
  name: string
  isEntry: boolean
  imports: string[]
  dynamicImports: string[]
  modules: Record<string, object>
  code: string
}

type GuardHookContext = {
  meta: { watchMode: boolean }
}

type GenerateBundleHook = (
  this: GuardHookContext,
  options: { minify?: unknown },
  bundle: Record<string, SyntheticChunk>
) => unknown

function isGenerateBundleHook(hook: unknown): hook is GenerateBundleHook {
  return typeof hook === 'function'
}

function makeChunk(
  fileName: string,
  bytes: number,
  options: {
    name?: string
    isEntry?: boolean
    imports?: string[]
    dynamicImports?: string[]
    modules?: Record<string, object>
  } = {}
): SyntheticChunk {
  return {
    type: 'chunk',
    fileName,
    name: options.name ?? fileName,
    isEntry: options.isEntry ?? false,
    imports: options.imports ?? [],
    dynamicImports: options.dynamicImports ?? [],
    modules: options.modules ?? {},
    code: 'a'.repeat(bytes)
  }
}

function makeIsolatedLazyChunks(): SyntheticChunk[] {
  return [
    makeChunk(`chunks/${PACKED_BACKEND_AGENT_SESSION_CHUNK}.js`, 1024, {
      name: PACKED_BACKEND_AGENT_SESSION_CHUNK,
      modules: Object.fromEntries(AGENT_SESSION_STARTUP_RPC_ROOT_SUFFIXES.map((id) => [id, {}]))
    }),
    makeChunk(`chunks/${PACKED_BACKEND_ORCHESTRATION_DB_CHUNK}.js`, 1024, {
      name: PACKED_BACKEND_ORCHESTRATION_DB_CHUNK,
      modules: Object.fromEntries(ORCHESTRATION_DB_ROOT_SUFFIXES.map((id) => [id, {}]))
    }),
    makeChunk(`chunks/${TERMINAL_RPC_CHUNK}.js`, 1024, {
      name: TERMINAL_RPC_CHUNK,
      modules: Object.fromEntries(TERMINAL_RPC_ROOT_SUFFIXES.map((id) => [id, {}]))
    }),
    makeChunk('chunks/main-lazy-browser.js', 1024, {
      name: 'main-lazy-browser',
      modules: Object.fromEntries(BROWSER_HUB_MODULE_SUFFIXES.map((id) => [id, {}]))
    })
  ]
}

function runMainChunkBudgetGuard(bundle: Record<string, SyntheticChunk>): void {
  const plugin = createMainChunkBudgetGuardPlugin()
  if (!isGenerateBundleHook(plugin.generateBundle)) {
    throw new Error('createMainChunkBudgetGuardPlugin().generateBundle is not a function')
  }
  plugin.generateBundle.call({ meta: { watchMode: false } }, {}, bundle)
}

function buildProfileIndexStoreBundle(params: {
  entryBytes: number
  sharedStartupBytes: number
  extraChunks?: SyntheticChunk[]
  entryImports?: string[]
  entryDynamicImports?: string[]
  startupDynamicImports?: string[]
}): Record<string, SyntheticChunk> {
  const entryChunk = makeChunk(`${PROFILE_INDEX_STORE_ENTRY}.js`, params.entryBytes, {
    name: PROFILE_INDEX_STORE_ENTRY,
    isEntry: true,
    imports: [SHARED_CLI_STARTUP_CHUNK, ...(params.entryImports ?? [])],
    dynamicImports: params.entryDynamicImports ?? []
  })
  const sharedStartupChunk = makeChunk(SHARED_CLI_STARTUP_CHUNK, params.sharedStartupBytes, {
    name: 'node-cli-startup',
    dynamicImports: params.startupDynamicImports ?? []
  })
  const chunks = [
    entryChunk,
    sharedStartupChunk,
    ...makeIsolatedLazyChunks(),
    ...(params.extraChunks ?? [])
  ]
  return Object.fromEntries(chunks.map((chunk) => [chunk.fileName, chunk]))
}

describe('mainChunkBudgetGuard profile-index-store static closure budget', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('passes when profile-index-store plus shared node-cli-startup equals the 2400 KiB limit', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const entryBytes = 16 * 1024
    const sharedStartupBytes = PROFILE_INDEX_STORE_BUDGET_BYTES - entryBytes
    const bundle = buildProfileIndexStoreBundle({ entryBytes, sharedStartupBytes })

    expect(() => runMainChunkBudgetGuard(bundle)).not.toThrow()
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[main-chunk-budget-guard] OK'))
  })

  it('fails and names profile-index-store when the static closure exceeds 2400 KiB by 1 byte', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const entryBytes = 16 * 1024
    const sharedStartupBytes = PROFILE_INDEX_STORE_BUDGET_BYTES - entryBytes + 1
    const bundle = buildProfileIndexStoreBundle({ entryBytes, sharedStartupBytes })

    expect(() => runMainChunkBudgetGuard(bundle)).toThrow(
      new RegExp(
        `worker "${PROFILE_INDEX_STORE_ENTRY}" static closure is ${PROFILE_INDEX_STORE_BUDGET_BYTES + 1} bytes \\(budget ${PROFILE_INDEX_STORE_BUDGET_BYTES}\\)`
      )
    )
  })

  it('excludes oversized dynamicImports chunks from the profile-index-store static budget', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const entryBytes = 16 * 1024
    const sharedStartupBytes = PROFILE_INDEX_STORE_BUDGET_BYTES - entryBytes
    const oversizedDynamicBytes = 4096 * 1024
    const dynamicFromEntry = makeChunk('chunks/node-dynamic-from-entry.js', oversizedDynamicBytes)
    const dynamicFromStartup = makeChunk(
      'chunks/node-dynamic-from-startup.js',
      oversizedDynamicBytes
    )

    const bundle = buildProfileIndexStoreBundle({
      entryBytes,
      sharedStartupBytes,
      entryDynamicImports: [dynamicFromEntry.fileName],
      startupDynamicImports: [dynamicFromStartup.fileName],
      extraChunks: [dynamicFromEntry, dynamicFromStartup]
    })

    expect(() => runMainChunkBudgetGuard(bundle)).not.toThrow()
  })

  it('counts a shared static dependency once even when reached through multiple static edges', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const entryBytes = 16 * 1024
    const helperBytes = 64 * 1024
    const sharedStartupBytes = PROFILE_INDEX_STORE_BUDGET_BYTES - entryBytes - helperBytes
    const helperChunk = makeChunk('chunks/node-profile-helper.js', helperBytes, {
      imports: [SHARED_CLI_STARTUP_CHUNK]
    })

    const bundle = buildProfileIndexStoreBundle({
      entryBytes,
      sharedStartupBytes,
      entryImports: [helperChunk.fileName],
      extraChunks: [helperChunk]
    })

    expect(() => runMainChunkBudgetGuard(bundle)).not.toThrow()
  })
})
