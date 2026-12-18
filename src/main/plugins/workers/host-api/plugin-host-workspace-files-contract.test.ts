import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
// TypeScript 7 is a native CLI; compiler API checks use the legacy JavaScript API package.
import ts from 'typescript-api'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  PLUGIN_EVENT_CAPABILITY,
  PLUGIN_EVENT_NAMES,
  PLUGIN_WORKSPACE_FILES_WATCH_SINCE,
  pluginEventCapabilityGranted
} from '../../../../shared/plugins/contributions/plugin-event-contribution'
import {
  PLUGIN_EVENT_PAYLOAD_SCHEMAS,
  type PluginWorkspaceFilesChanged
} from '../../../../shared/plugins/events/plugin-events'
import { parsePluginManifest } from '../../../../shared/plugins/manifest/plugin-manifest'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX } from '../../../../shared/plugins/workers/plugin-host-api-workspace-files'
import { FileWriteIfUnchanged } from '../../../../shared/rpc-contract/filesystem/files-mutation-params'
import { writeLocalTextFileWithDiskPrecondition } from '../../../filesystem/local-file-io/local-disk-write-precondition'
import type { ValidDiscoveredPlugin } from '../../discovery/plugin-discovery'
import { PluginWorkspaceFileWatches } from '../../events/plugin-workspace-file-watches'
import { PluginAuditLog } from '../../logging/plugin-audit-log'
import type { PluginRuntimeFileWatch } from '../../runtime/plugin-runtime-file-watch'
import {
  createPluginServiceHostCall,
  resolvePluginServiceHostCallPolicy
} from '../../runtime/plugin-service-host-call'
import type { PluginHostCallPolicy } from './plugin-host-call-adapter'
import type { PluginRuntimeDelegate } from './plugin-host-service-bindings'

const REPO_ROOT = resolve(import.meta.dirname, '../../../../..')
const PLUGIN_TYPES_DIR = join(REPO_ROOT, 'resources', 'plugins', 'types')
const PLUGIN_DECLARATIVE_DIR = join(REPO_ROOT, 'resources', 'plugins', 'declarative')
const MANIFEST_SCHEMA_PATH = join(
  REPO_ROOT,
  'docs',
  'schemas',
  'plugins',
  'orca-plugin.v2.schema.json'
)
const HOST_API_DOC_PATH = join(REPO_ROOT, 'docs', 'reference', 'plugin-host-api.md')
const MANIFEST_DOC_PATH = join(REPO_ROOT, 'docs', 'reference', 'plugin-manifest.md')

const HOST_API_1_11_FILE_METHODS = [
  'workspaceFiles.read',
  'workspaceFiles.writeIfUnchanged',
  'workspaceFiles.readBase64',
  'workspaceFiles.writeBase64',
  'workspaceFiles.readDir',
  'workspaceFiles.listMarkdownDocuments',
  'workspaceFiles.createDir',
  'workspaceFiles.rename',
  'workspaceFiles.delete'
] as const

const HOST_API_1_12_WATCH_METHODS = [
  'workspaceFiles.watchStart',
  'workspaceFiles.watchStop'
] as const

const temporaryDirectories: string[] = []

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function createTempDir(prefix: string): Promise<string> {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  await mkdir(base, { recursive: true })
  const rawDirectory = await mkdtemp(join(base, prefix))
  temporaryDirectories.push(rawDirectory)
  return realpath(rawDirectory)
}

async function stagePublishedPluginTypings(projectDir: string): Promise<string> {
  const typesRoot = join(projectDir, '.orca', 'types')
  const packages: readonly { dir: string; root: string; files: readonly string[] }[] = [
    {
      dir: 'orca',
      root: PLUGIN_DECLARATIVE_DIR,
      files: [
        'orca.d.ts',
        'orca-components.d.ts',
        'orca-components-layout.d.ts',
        'orca-components-data.d.ts'
      ]
    },
    {
      dir: 'orca-host',
      root: PLUGIN_TYPES_DIR,
      files: ['orca-host.d.ts', 'orca-host-workspace-files.d.ts']
    },
    { dir: 'orca-frame', root: PLUGIN_TYPES_DIR, files: ['orca-frame.d.ts'] },
    { dir: 'orca-worker', root: PLUGIN_TYPES_DIR, files: ['orca-worker.d.ts'] },
    { dir: 'orca-services', root: PLUGIN_TYPES_DIR, files: ['orca-services.d.ts'] }
  ]

  for (const pkg of packages) {
    const targetDir = join(typesRoot, pkg.dir)
    await mkdir(targetDir, { recursive: true })
    const parts = await Promise.all(pkg.files.map((file) => readFile(join(pkg.root, file), 'utf8')))
    await writeFile(join(targetDir, 'index.d.ts'), parts.join('\n'))
  }
  return typesRoot
}

function typeCheckWorkerSource(entryPath: string, typesRoot: string): readonly string[] {
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    isolatedModules: true,
    preserveSymlinks: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    typeRoots: [typesRoot],
    types: ['orca', 'orca-host', 'orca-frame', 'orca-worker', 'orca-services']
  }
  const program = ts.createProgram([entryPath], options)
  const diagnostics = ts.getPreEmitDiagnostics(program)
  return diagnostics.map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
    if (diagnostic.file && diagnostic.start !== undefined) {
      const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
      return `${diagnostic.file.fileName}:${line + 1}:${character + 1} TS${diagnostic.code}: ${message}`
    }
    return `TS${diagnostic.code}: ${message}`
  })
}

const jsonObjectSchema = z.record(z.string(), z.unknown())

const manifestSchemaSinceAnnotations = z.object({
  $defs: z.object({
    Capability: z.object({
      properties: z.object({
        kind: z.object({
          'x-orca-enum-since': z.record(z.string(), z.string())
        })
      })
    }),
    EventContribution: z.object({
      properties: z.object({
        on: z.object({
          'x-orca-enum-since': z.record(z.string(), z.string())
        })
      })
    })
  })
})

const minimalWorkspaceFilesManifest = {
  manifestVersion: 2 as const,
  execution: 'trusted-worker' as const,
  id: 'workspace-files-contract',
  publisher: 'acme',
  name: 'Workspace Files Contract',
  version: '1.0.0',
  engines: { orca: `>=${PLUGIN_WORKSPACE_FILES_WATCH_SINCE}` },
  main: 'dist/worker.mjs',
  capabilities: [{ kind: 'files:read' as const }, { kind: 'files:write' as const }],
  contributes: {
    events: [{ on: 'workspace.files.changed' as const }]
  }
}

const statParamsSchema = z.object({ relativePath: z.string() })
const readChunkParamsSchema = z.object({
  relativePath: z.string(),
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive()
})
const readResultSchema = z.object({ content: z.string(), signature: z.string() })
const watchStartResultSchema = z.object({ watchId: z.string() })

function discoveredPluginFromManifest(
  rawManifest: unknown,
  rootDir: string
): ValidDiscoveredPlugin {
  const parsed = parsePluginManifest(rawManifest)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) {
    throw new Error(parsed.error)
  }
  const pluginKey = `${parsed.manifest.publisher ?? 'local'}.${parsed.manifest.id}`
  return {
    pluginKey,
    rootDir,
    manifest: parsed.manifest,
    consentFingerprint: `fingerprint:${pluginKey}`,
    contentHash: null,
    isDev: false
  }
}

it('type-checks a worker using all 1.11 workspace file methods and 1.12 watch APIs against published typings', async () => {
  const projectDir = await createTempDir('orca-plugin-typings-contract-')
  const typesRoot = await stagePublishedPluginTypings(projectDir)

  const workerSource = [
    "import type { Activate, JsonValue, OrcaWorkerApi, PluginEvents } from 'orca/worker'",
    '',
    'const activate: Activate = async (orca: OrcaWorkerApi) => {',
    "  const workspaceId = 'workspace-1'",
    '',
    "  const readRes: { content: string; signature: string } = await orca.host.call('workspaceFiles.read', {",
    '    workspaceId,',
    "    relativePath: '.orca-board/card.md'",
    '  })',
    "  const writeRes: JsonValue = await orca.host.call('workspaceFiles.writeIfUnchanged', {",
    '    workspaceId,',
    "    relativePath: '.orca-board/card.md',",
    '    content: readRes.content,',
    '    expectedSignature: readRes.signature',
    '  })',
    '  const base64Read: { contentBase64: string; bytesRead: number; eof: boolean } = await orca.host.call(',
    "    'workspaceFiles.readBase64',",
    "    { workspaceId, relativePath: 'assets/logo.png', offset: 0, length: 1024 }",
    '  )',
    "  const base64Write: { ok: true } = await orca.host.call('workspaceFiles.writeBase64', {",
    '    workspaceId,',
    "    relativePath: 'assets/copy.png',",
    '    contentBase64: base64Read.contentBase64',
    '  })',
    '  const dirRes: {',
    '    entries: { name: string; isDirectory: boolean; isSymlink: boolean }[]',
    '    truncated: boolean',
    "  } = await orca.host.call('workspaceFiles.readDir', { workspaceId, relativePath: '' })",
    '  const docsRes: {',
    '    documents: { relativePath: string; basename: string; name: string }[]',
    "  } = await orca.host.call('workspaceFiles.listMarkdownDocuments', { workspaceId })",
    "  const mkdirRes: { ok: true } = await orca.host.call('workspaceFiles.createDir', {",
    '    workspaceId,',
    "    relativePath: 'pages'",
    '  })',
    "  const renameRes: { ok: true } = await orca.host.call('workspaceFiles.rename', {",
    '    workspaceId,',
    "    oldRelativePath: 'old.md',",
    "    newRelativePath: 'new.md'",
    '  })',
    "  const deleteRes: { ok: true } = await orca.host.call('workspaceFiles.delete', {",
    '    workspaceId,',
    "    relativePath: 'new.md',",
    '    recursive: false',
    '  })',
    '',
    "  const defaultWatch: { watchId: string } = await orca.host.call('workspaceFiles.watchStart', {",
    '    workspaceId',
    '  })',
    "  const prefixedWatch: { watchId: string } = await orca.host.call('workspaceFiles.watchStart', {",
    '    workspaceId,',
    "    watchPrefix: '.orca-board'",
    '  })',
    "  const stopRes: { ok: true } = await orca.host.call('workspaceFiles.watchStop', {",
    '    watchId: prefixedWatch.watchId',
    '  })',
    '',
    "  const disposable = orca.events.on('workspace.files.changed', (payload) => {",
    "    const typed: PluginEvents['workspace.files.changed'] = payload",
    '    const id: string = typed.workspaceId',
    '    const rel: string = typed.relativePath',
    '    const kind:',
    "      | 'create'",
    "      | 'update'",
    "      | 'delete'",
    "      | 'overflow'",
    "      | 'disconnected'",
    "      | 'resync'",
    "      | 'unavailable' = typed.kind",
    '    orca.log(`${id}:${rel}:${kind}`)',
    '  })',
    '  void [writeRes, base64Write, dirRes, docsRes, mkdirRes, renameRes, deleteRes, defaultWatch, stopRes]',
    '  disposable.dispose()',
    '}',
    '',
    'export default activate',
    ''
  ].join('\n')

  const validWorkerPath = join(projectDir, 'worker.ts')
  await writeFile(validWorkerPath, workerSource)
  expect(typeCheckWorkerSource(validWorkerPath, typesRoot)).toEqual([])

  // Confirm the compiler enforces workspaceFiles method and event payload types strictly.
  const invalidWorkerPath = join(projectDir, 'invalid-worker.ts')
  await writeFile(
    invalidWorkerPath,
    [
      "import type { Activate } from 'orca/worker'",
      'export const activate: Activate = async (orca) => {',
      "  await orca.host.call('workspaceFiles.watchStart', { workspaceId: 123 })",
      "  orca.events.on('workspace.files.changed', (payload) => {",
      '    const badKind: number = payload.kind',
      '    void badKind',
      '  })',
      '}',
      ''
    ].join('\n')
  )
  const invalidDiagnostics = typeCheckWorkerSource(invalidWorkerPath, typesRoot)
  expect(invalidDiagnostics.length).toBeGreaterThanOrEqual(2)
})

it('validates minimal workspace-files manifests against the compiled JSON Schema, docs, and manifest parser', async () => {
  const [schemaText, hostApiDoc, manifestDoc] = await Promise.all([
    readFile(MANIFEST_SCHEMA_PATH, 'utf8'),
    readFile(HOST_API_DOC_PATH, 'utf8'),
    readFile(MANIFEST_DOC_PATH, 'utf8')
  ])

  const rawSchema = jsonObjectSchema.parse(JSON.parse(schemaText))
  const ajv = new Ajv2020({ allErrors: true, keywords: ['x-orca-since', 'x-orca-enum-since'] })
  const validateSchema = ajv.compile(rawSchema)

  expect(validateSchema(minimalWorkspaceFilesManifest)).toBe(true)
  expect(validateSchema.errors).toBeNull()

  // Reject invalid capability, invalid event name, invalid execution tier, and missing required fields.
  expect(
    validateSchema({
      ...minimalWorkspaceFilesManifest,
      capabilities: [{ kind: 'files:admin' }]
    })
  ).toBe(false)
  expect(
    validateSchema({
      ...minimalWorkspaceFilesManifest,
      contributes: { events: [{ on: 'workspace.files.unknown' }] }
    })
  ).toBe(false)
  expect(
    validateSchema({
      ...minimalWorkspaceFilesManifest,
      execution: 'untrusted'
    })
  ).toBe(false)
  const { name: _omittedName, ...withoutRequiredName } = minimalWorkspaceFilesManifest
  expect(validateSchema(withoutRequiredName)).toBe(false)

  const annotations = manifestSchemaSinceAnnotations.parse(rawSchema)
  expect(annotations.$defs.Capability.properties.kind['x-orca-enum-since']['files:read']).toBe(
    PLUGIN_WORKSPACE_FILES_WATCH_SINCE
  )
  expect(annotations.$defs.Capability.properties.kind['x-orca-enum-since']['files:write']).toBe(
    PLUGIN_WORKSPACE_FILES_WATCH_SINCE
  )
  expect(
    annotations.$defs.EventContribution.properties.on['x-orca-enum-since'][
      'workspace.files.changed'
    ]
  ).toBe(PLUGIN_WORKSPACE_FILES_WATCH_SINCE)

  for (const method of HOST_API_1_11_FILE_METHODS) {
    expect(PLUGIN_HOST_API[method].since).toBe(11)
    expect(hostApiDoc).toContain(`[\`${method}\`]`)
  }
  for (const method of HOST_API_1_12_WATCH_METHODS) {
    expect(PLUGIN_HOST_API[method].since).toBe(12)
    expect(hostApiDoc).toContain(`[\`${method}\`]`)
  }
  expect(hostApiDoc).toContain('`workspace.files.changed`')
  expect(manifestDoc).toContain('"files:read"')
  expect(manifestDoc).toContain('"files:write"')
  expect(manifestDoc).toContain('"workspace.files.changed"')

  expect(PLUGIN_EVENT_NAMES).toContain('workspace.files.changed')
  expect(PLUGIN_EVENT_CAPABILITY['workspace.files.changed']).toBe('files:read')
  expect(pluginEventCapabilityGranted('workspace.files.changed', ['files:read'])).toBe(true)
  expect(pluginEventCapabilityGranted('workspace.files.changed', ['files:write'])).toBe(false)

  const parsed = parsePluginManifest(minimalWorkspaceFilesManifest)
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) {
    throw new Error(parsed.error)
  }
  expect(parsed.manifest.capabilities.map((capability) => capability.kind)).toEqual([
    'files:read',
    'files:write'
  ])
  expect(parsed.manifest.contributes.events.map((event) => event.on)).toEqual([
    'workspace.files.changed'
  ])

  const missingFilesRead = parsePluginManifest({
    ...minimalWorkspaceFilesManifest,
    capabilities: [{ kind: 'files:write' }]
  })
  expect(missingFilesRead.ok).toBe(false)

  const engineTooOld = parsePluginManifest({
    ...minimalWorkspaceFilesManifest,
    engines: { orca: '>=1.4.200' }
  })
  expect(engineTooOld.ok).toBe(false)
})

it('resolves host policy from validated manifests and executes file read/write plus explicit and default-prefix watches', async () => {
  vi.useFakeTimers()

  const root = await createTempDir('orca-plugin-files-contract-ws-')
  const pluginsDataDir = await createTempDir('orca-plugin-files-contract-data-')
  await mkdir(join(root, DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX), { recursive: true })
  const cardPath = join(root, DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX, 'card.md')
  await writeFile(cardPath, '# Todo\n', 'utf8')

  const subscribedPlugin = discoveredPluginFromManifest(
    minimalWorkspaceFilesManifest,
    join(pluginsDataDir, 'subscribed-plugin')
  )
  const unsubscribedPlugin = discoveredPluginFromManifest(
    {
      ...minimalWorkspaceFilesManifest,
      id: 'workspace-files-no-events',
      contributes: {}
    },
    join(pluginsDataDir, 'unsubscribed-plugin')
  )
  const approvedPlugins = new Map<string, ValidDiscoveredPlugin>([
    [subscribedPlugin.pluginKey, subscribedPlugin],
    [unsubscribedPlugin.pluginKey, unsubscribedPlugin]
  ])

  const receivedEvents: { pluginId: string; event: PluginWorkspaceFilesChanged }[] = []
  const watches = new PluginWorkspaceFileWatches((pluginId, event) => {
    receivedEvents.push({ pluginId, event })
  })

  const activeStreams: { emit: (frame: unknown) => void; signal: AbortSignal }[] = []
  const watchRuntimeFiles: PluginRuntimeFileWatch = (_route, emit, signal) => {
    activeStreams.push({ emit, signal })
    emit({ type: 'root', rootPath: root })
    emit({ type: 'ready' })
    return new Promise((done) => {
      signal.addEventListener('abort', () => done(), { once: true })
    })
  }

  const resolveInsideRoot = (relativePath: string): string => {
    const resolved = resolve(root, relativePath)
    if (resolved !== root && !resolved.startsWith(root + sep)) {
      throw new Error('path is outside the workspace')
    }
    return resolved
  }

  const runtimeDelegate: PluginRuntimeDelegate = {
    watchRuntimeFiles,
    callRuntime: async (method, params) => {
      if (method === 'worktree.show') {
        return { worktree: { id: 'workspace-1', path: root, hostId: 'local' } }
      }
      if (method === 'files.stat') {
        const { relativePath } = statParamsSchema.parse(params)
        const info = await stat(resolveInsideRoot(relativePath))
        return { size: info.size, isDirectory: info.isDirectory() }
      }
      if (method === 'files.readChunk') {
        const { relativePath, offset, length } = readChunkParamsSchema.parse(params)
        const bytes = await readFile(resolveInsideRoot(relativePath))
        const end = Math.min(offset + length, bytes.length)
        return {
          contentBase64: bytes.subarray(offset, end).toString('base64'),
          bytesRead: end - offset,
          eof: end >= bytes.length
        }
      }
      if (method === 'files.writeIfUnchanged') {
        const parsedWrite = FileWriteIfUnchanged.parse(params)
        return writeLocalTextFileWithDiskPrecondition(
          resolveInsideRoot(parsedWrite.relativePath),
          parsedWrite.content,
          parsedWrite.diskPrecondition
        )
      }
      return undefined
    },
    resolveActiveWorktreeContext: async () => null,
    listTerminals: async () => ({ terminals: [] }),
    sendTerminal: async () => ({ accepted: false }),
    dispatchPluginNotification: async () => ({ delivered: false })
  }

  const audit = new PluginAuditLog(pluginsDataDir)
  const resolvedPolicies: { pluginKey: string; policy: PluginHostCallPolicy }[] = []
  const executeHostCall = createPluginServiceHostCall((pluginKey, caller) => {
    const policy = resolvePluginServiceHostCallPolicy({
      pluginKey,
      caller,
      findApprovedPlugin: (key) => approvedPlugins.get(key) ?? null,
      runtimeDelegate,
      workspaceFileWatches: watches,
      pluginsDataDir,
      desktop: null,
      panels: null,
      sinks: {},
      audit
    })
    resolvedPolicies.push({ pluginKey, policy })
    return policy
  })

  const pluginId = subscribedPlugin.pluginKey
  const workerLifetime = new AbortController()
  const caller = { workerLifetime: workerLifetime.signal }

  try {
    const initialRead = await executeHostCall(
      pluginId,
      'workspaceFiles.read',
      {
        workspaceId: 'workspace-1',
        relativePath: `${DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX}/card.md`
      },
      'worker',
      caller
    )
    expect(initialRead.ok).toBe(true)
    if (!initialRead.ok) {
      throw new Error(initialRead.error)
    }
    const initialFile = readResultSchema.parse(initialRead.value)
    expect(initialFile.content).toBe('# Todo\n')

    const subscribedPolicy = resolvedPolicies.at(-1)?.policy
    expect(subscribedPolicy?.grantedCapabilities).toEqual(['files:read', 'files:write'])
    expect(subscribedPolicy?.services?.declaresWorkspaceFileEvents).toBe(true)
    expect(subscribedPolicy?.services?.workspaceFileWatches).toBe(watches)

    const updated = await executeHostCall(
      pluginId,
      'workspaceFiles.writeIfUnchanged',
      {
        workspaceId: 'workspace-1',
        relativePath: `${DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX}/card.md`,
        content: '# Done\n',
        expectedSignature: initialFile.signature
      },
      'worker',
      caller
    )
    expect(updated).toEqual({ ok: true, value: { ok: true } })
    expect(await readFile(cardPath, 'utf8')).toBe('# Done\n')

    // Explicit watchPrefix watchStart -> deliver events -> watchStop.
    const started = await executeHostCall(
      pluginId,
      'workspaceFiles.watchStart',
      { workspaceId: 'workspace-1', watchPrefix: DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX },
      'worker',
      caller
    )
    expect(started.ok).toBe(true)
    if (!started.ok) {
      throw new Error(started.error)
    }
    const { watchId } = watchStartResultSchema.parse(started.value)
    expect(activeStreams).toHaveLength(1)

    activeStreams[0].emit({
      type: 'changed',
      events: [
        { kind: 'update', absolutePath: cardPath },
        {
          kind: 'create',
          absolutePath: join(root, DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX, 'new-card.md')
        }
      ]
    })
    await vi.advanceTimersByTimeAsync(150)

    expect(receivedEvents).toEqual([
      {
        pluginId,
        event: {
          workspaceId: 'workspace-1',
          relativePath: `${DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX}/card.md`,
          kind: 'update'
        }
      },
      {
        pluginId,
        event: {
          workspaceId: 'workspace-1',
          relativePath: `${DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX}/new-card.md`,
          kind: 'create'
        }
      }
    ])
    for (const item of receivedEvents) {
      expect(() =>
        PLUGIN_EVENT_PAYLOAD_SCHEMAS['workspace.files.changed'].parse(item.event)
      ).not.toThrow()
    }

    const stopped = await executeHostCall(
      pluginId,
      'workspaceFiles.watchStop',
      { watchId },
      'worker',
      caller
    )
    expect(stopped).toEqual({ ok: true, value: { ok: true } })
    expect(activeStreams[0].signal.aborted).toBe(true)

    activeStreams[0].emit({
      type: 'changed',
      events: [{ kind: 'delete', absolutePath: cardPath }]
    })
    await vi.advanceTimersByTimeAsync(150)
    expect(receivedEvents).toHaveLength(2)

    // Omitting watchPrefix uses DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX and stops cleanly via watchStop.
    const defaultStarted = await executeHostCall(
      pluginId,
      'workspaceFiles.watchStart',
      { workspaceId: 'workspace-1' },
      'worker',
      caller
    )
    expect(defaultStarted.ok).toBe(true)
    if (!defaultStarted.ok) {
      throw new Error(defaultStarted.error)
    }
    const { watchId: defaultWatchId } = watchStartResultSchema.parse(defaultStarted.value)
    expect(activeStreams).toHaveLength(2)

    activeStreams[1].emit({
      type: 'changed',
      events: [
        {
          kind: 'create',
          absolutePath: join(root, DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX, 'default-card.md')
        },
        { kind: 'create', absolutePath: join(root, 'outside-default.md') }
      ]
    })
    await vi.advanceTimersByTimeAsync(150)

    expect(receivedEvents).toHaveLength(3)
    expect(receivedEvents[2]).toEqual({
      pluginId,
      event: {
        workspaceId: 'workspace-1',
        relativePath: `${DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX}/default-card.md`,
        kind: 'create'
      }
    })
    expect(() =>
      PLUGIN_EVENT_PAYLOAD_SCHEMAS['workspace.files.changed'].parse(receivedEvents[2].event)
    ).not.toThrow()

    const defaultStopped = await executeHostCall(
      pluginId,
      'workspaceFiles.watchStop',
      { watchId: defaultWatchId },
      'worker',
      caller
    )
    expect(defaultStopped).toEqual({ ok: true, value: { ok: true } })
    expect(activeStreams[1].signal.aborted).toBe(true)

    activeStreams[1].emit({
      type: 'changed',
      events: [
        {
          kind: 'delete',
          absolutePath: join(root, DEFAULT_PLUGIN_WORKSPACE_WATCH_PREFIX, 'default-card.md')
        }
      ]
    })
    await vi.advanceTimersByTimeAsync(150)
    expect(receivedEvents).toHaveLength(3)

    // Confirm production policy wiring refuses watchStart for a manifest without workspace.files.changed.
    const withoutSubscription = await executeHostCall(
      unsubscribedPlugin.pluginKey,
      'workspaceFiles.watchStart',
      { workspaceId: 'workspace-1' },
      'worker',
      caller
    )
    expect(withoutSubscription).toMatchObject({ ok: false, code: 'not_permitted' })
    const unsubscribedPolicy = resolvedPolicies.at(-1)?.policy
    expect(unsubscribedPolicy?.grantedCapabilities).toEqual(['files:read', 'files:write'])
    expect(unsubscribedPolicy?.services?.declaresWorkspaceFileEvents).toBe(false)
    expect(unsubscribedPolicy?.services?.workspaceFileWatches).toBe(watches)
  } finally {
    await audit.flush()
  }
})
