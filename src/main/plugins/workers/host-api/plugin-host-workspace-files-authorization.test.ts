import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../shared/file-access/files-runtime-capabilities'
import { STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY } from '../../../../shared/file-write/staged-file-save'
import { REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { PluginRuntimeFileWatch } from '../../runtime/plugin-runtime-file-watch'
import { PluginWorkspaceFileWatches } from '../../events/plugin-workspace-file-watches'
import { executePluginHostCall } from './plugin-host-methods'
import { bindPluginHostServices } from './plugin-host-service-bindings'
import type { PluginRuntimeRpc } from './plugin-host-runtime-call'
import { pluginHostCallRevoked, type PluginHostCallScope } from './plugin-host-call-scope'

const BOTH: PluginCapabilityKind[] = ['files:read', 'files:write']
const PLUGIN = 'test.files'

const temporaryDirectories: string[] = []

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function temporaryRoot(): Promise<string> {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  await mkdir(base, { recursive: true })
  const directory = await mkdtemp(join(base, 'orca-workspace-files-'))
  temporaryDirectories.push(directory)
  return directory
}

function localRoute(rootPath: string) {
  return {
    worktree: { id: 'workspace-1', path: rootPath, hostId: 'local' }
  }
}

function runtimeRoute(environmentId = 'environment-1') {
  return {
    worktree: {
      id: 'workspace-1',
      path: '/remote/workspace',
      hostId: `runtime:${encodeURIComponent(environmentId)}`
    }
  }
}

type Call = { method: string; params: unknown; options?: unknown }

const watchStartResult = z.object({ watchId: z.string().uuid() })

const UPLOAD_CAPABILITIES = [
  FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
  STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY,
  REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY
]

function services(
  runtimeCalls: Call[],
  environmentCalls: Call[],
  handlers: {
    runtime?: (method: string, params: unknown) => unknown
    environment?: (method: string, params: unknown) => unknown
    watchRuntimeFiles?: PluginRuntimeFileWatch
    workspaceFileWatches?: PluginWorkspaceFileWatches
    declaresWorkspaceFileEvents?: boolean
  } = {}
) {
  const callRuntime: PluginRuntimeRpc = async (method, params, options) => {
    runtimeCalls.push({ method, params, options })
    return handlers.runtime ? handlers.runtime(method, params) : undefined
  }
  return bindPluginHostServices({
    pluginsDataDir: '',
    declaresWorkspaceFileEvents: handlers.declaresWorkspaceFileEvents,
    workspaceFileWatches: handlers.workspaceFileWatches,
    delegate: {
      callRuntime,
      watchRuntimeFiles: handlers.watchRuntimeFiles,
      callRuntimeEnvironment: async (environmentId, method, params, options) => {
        environmentCalls.push({ method, params, options })
        const result = await (handlers.environment
          ? handlers.environment(method, params)
          : undefined)
        return {
          id: method,
          ok: true,
          result,
          _meta: { runtimeId: environmentId }
        } satisfies RuntimeRpcResponse<unknown>
      },
      resolveActiveWorktreeContext: async () => null,
      listTerminals: async () => ({ terminals: [] }),
      sendTerminal: async () => ({ accepted: false }),
      dispatchPluginNotification: async () => ({ delivered: false })
    }
  })
}

function callHost(
  hostServices: ReturnType<typeof services>,
  method: string,
  params: unknown,
  grantedCapabilities: readonly PluginCapabilityKind[] | null = BOTH,
  scope?: PluginHostCallScope
) {
  return executePluginHostCall({
    pluginId: PLUGIN,
    method,
    params,
    surface: 'worker',
    grantedCapabilities,
    services: hostServices,
    audit: { record: async () => undefined },
    scope: scope ?? { assertActive: () => undefined, signal: new AbortController().signal }
  })
}

const WORKSPACE_FILE_METHODS = [
  {
    method: 'workspaceFiles.read',
    capability: 'files:read',
    params: { workspaceId: 'workspace-1', relativePath: 'a.md' }
  },
  {
    method: 'workspaceFiles.readBase64',
    capability: 'files:read',
    params: { workspaceId: 'workspace-1', relativePath: 'a.png', offset: 0, length: 16 }
  },
  {
    method: 'workspaceFiles.readDir',
    capability: 'files:read',
    params: { workspaceId: 'workspace-1', relativePath: '' }
  },
  {
    method: 'workspaceFiles.listMarkdownDocuments',
    capability: 'files:read',
    params: { workspaceId: 'workspace-1' }
  },
  {
    method: 'workspaceFiles.writeIfUnchanged',
    capability: 'files:write',
    params: {
      workspaceId: 'workspace-1',
      relativePath: 'a.md',
      content: 'next',
      expectedSignature: 'aaaa-bbbb-1'
    }
  },
  {
    method: 'workspaceFiles.writeBase64',
    capability: 'files:write',
    params: {
      workspaceId: 'workspace-1',
      relativePath: 'a.png',
      contentBase64: Buffer.from('x').toString('base64')
    }
  },
  {
    method: 'workspaceFiles.createDir',
    capability: 'files:write',
    params: { workspaceId: 'workspace-1', relativePath: 'pages' }
  },
  {
    method: 'workspaceFiles.rename',
    capability: 'files:write',
    params: { workspaceId: 'workspace-1', oldRelativePath: 'a.md', newRelativePath: 'b.md' }
  },
  {
    method: 'workspaceFiles.delete',
    capability: 'files:write',
    params: { workspaceId: 'workspace-1', relativePath: 'a.md' }
  }
] as const

it.each(WORKSPACE_FILE_METHODS)(
  '$method requires $capability and refuses panels',
  async ({ method, capability, params }) => {
    const runtimeCalls: Call[] = []
    const environmentCalls: Call[] = []
    const hostServices = services(runtimeCalls, environmentCalls)
    const wrongCapability: PluginCapabilityKind[] =
      capability === 'files:read' ? ['files:write'] : ['files:read']

    for (const granted of [[], wrongCapability] as const) {
      const denied = await callHost(hostServices, method, params, granted)
      expect(denied).toMatchObject({ ok: false, code: 'capability_denied' })
    }
    const revoked = await callHost(hostServices, method, params, null)
    expect(revoked).toMatchObject({ ok: false, code: 'consent_required' })

    const frame = await executePluginHostCall({
      pluginId: PLUGIN,
      method,
      params,
      surface: 'panel',
      grantedCapabilities: [capability],
      services: hostServices,
      scope: { assertActive: () => undefined }
    })
    expect(frame).toMatchObject({ ok: false, code: 'not_permitted' })
    expect(runtimeCalls).toEqual([])
    expect(environmentCalls).toEqual([])
  }
)

it('stops a mutation that loses approval during its audit write before reaching runtime', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls)
  let active = true
  const scope: PluginHostCallScope = {
    assertActive: () => {
      if (!active) {
        throw pluginHostCallRevoked()
      }
    },
    signal: new AbortController().signal
  }
  const result = await executePluginHostCall({
    pluginId: PLUGIN,
    method: 'workspaceFiles.createDir',
    params: { workspaceId: 'workspace-1', relativePath: 'pages' },
    surface: 'worker',
    grantedCapabilities: BOTH,
    services: hostServices,
    audit: {
      record: async (entry) => {
        if (entry.outcome === 'attempt') {
          active = false
        }
      }
    },
    scope
  })
  expect(result).toMatchObject({ ok: false, code: 'consent_required' })
  expect(runtimeCalls).toEqual([])
  expect(environmentCalls).toEqual([])
})

it.each([
  [
    'writeBase64',
    {
      workspaceId: 'workspace-1',
      relativePath: 'assets/picture.png',
      contentBase64: Buffer.from('x').toString('base64')
    }
  ],
  ['createDir', { workspaceId: 'workspace-1', relativePath: 'pages' }],
  ['rename', { workspaceId: 'workspace-1', oldRelativePath: 'a.md', newRelativePath: 'b.md' }],
  ['delete', { workspaceId: 'workspace-1', relativePath: 'old.md' }]
] as const)(
  'refuses %s on a paired server without mutation ownership before any operation',
  async (method, params) => {
    const runtimeCalls: Call[] = []
    const environmentCalls: Call[] = []
    const hostServices = services(runtimeCalls, environmentCalls, {
      runtime: () => runtimeRoute(),
      environment: (call) => (call === 'status.get' ? { capabilities: [] } : undefined)
    })

    const result = await callHost(hostServices, `workspaceFiles.${method}`, params)
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(environmentCalls.map((call) => call.method)).toEqual(['status.get'])
  }
)

it.each(UPLOAD_CAPABILITIES)(
  'refuses an upload when the paired server lacks %s',
  async (missing) => {
    const runtimeCalls: Call[] = []
    const environmentCalls: Call[] = []
    const capabilities = UPLOAD_CAPABILITIES.filter((capability) => capability !== missing)
    const hostServices = services(runtimeCalls, environmentCalls, {
      runtime: () => runtimeRoute(),
      environment: (method) => (method === 'status.get' ? { capabilities } : { ok: true })
    })

    const result = await callHost(hostServices, 'workspaceFiles.writeBase64', {
      workspaceId: 'workspace-1',
      relativePath: 'assets/picture.png',
      contentBase64: Buffer.from('x').toString('base64')
    })
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(environmentCalls.map((call) => call.method)).toEqual(['status.get'])
  }
)

it.skipIf(process.platform === 'win32')(
  'refuses a new file under an escaping ancestor symlink before writing',
  async () => {
    const root = await temporaryRoot()
    const outside = await temporaryRoot()
    await symlink(outside, join(root, 'escape'))
    const runtimeCalls: Call[] = []
    const hostServices = services(runtimeCalls, [], {
      runtime: (method) => (method === 'worktree.show' ? localRoute(root) : undefined)
    })

    const result = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
      workspaceId: 'workspace-1',
      relativePath: 'escape/new.md',
      content: 'secret',
      expectedSignature: 'aaaa-bbbb-1'
    })
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
  }
)

it.skipIf(process.platform === 'win32')(
  'refuses a rename whose source or destination escapes through a symlink before calling the host',
  async () => {
    const root = await temporaryRoot()
    const outside = await temporaryRoot()
    await writeFile(join(outside, 'secret.txt'), 'secret')
    await symlink(outside, join(root, 'escape'))
    await writeFile(join(root, 'inside.md'), 'inside')
    const runtimeCalls: Call[] = []
    const hostServices = services(runtimeCalls, [], {
      runtime: (method) => (method === 'worktree.show' ? localRoute(root) : undefined)
    })

    const fromOutside = await callHost(hostServices, 'workspaceFiles.rename', {
      workspaceId: 'workspace-1',
      oldRelativePath: 'escape/secret.txt',
      newRelativePath: 'moved.md'
    })
    expect(fromOutside).toMatchObject({ ok: false, code: 'invalid_params' })
    const toOutside = await callHost(hostServices, 'workspaceFiles.rename', {
      workspaceId: 'workspace-1',
      oldRelativePath: 'inside.md',
      newRelativePath: 'escape/moved.md'
    })
    expect(toOutside).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show', 'worktree.show'])
  }
)

it.skipIf(process.platform === 'win32')(
  'refuses a watch prefix that escapes through a symlink without opening a watch',
  async () => {
    const root = await temporaryRoot()
    const outside = await temporaryRoot()
    await symlink(outside, join(root, 'escape'))
    const runtimeCalls: Call[] = []
    const watches = new PluginWorkspaceFileWatches(() => undefined)
    const hostServices = services(runtimeCalls, [], {
      runtime: (method) => (method === 'worktree.show' ? localRoute(root) : undefined),
      watchRuntimeFiles: async () => {
        throw new Error('a refused watch prefix must not open the stream')
      },
      workspaceFileWatches: watches,
      declaresWorkspaceFileEvents: true
    })

    const result = await callHost(hostServices, 'workspaceFiles.watchStart', {
      workspaceId: 'workspace-1',
      watchPrefix: 'escape'
    })
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
    expect(watches.hasPluginWatches(PLUGIN)).toBe(false)
  }
)

it('refuses watchStart without the declared event or watch services', async () => {
  const runtimeCalls: Call[] = []
  const missingServices = services(runtimeCalls, [])
  const unavailable = await callHost(missingServices, 'workspaceFiles.watchStart', {
    workspaceId: 'workspace-1'
  })
  expect(unavailable).toMatchObject({ ok: false, code: 'unavailable' })
  expect(runtimeCalls).toEqual([])

  const watches = new PluginWorkspaceFileWatches(() => undefined)
  const undeclared = services(runtimeCalls, [], {
    runtime: (method) => (method === 'worktree.show' ? localRoute('/tmp') : undefined),
    watchRuntimeFiles: async () => undefined,
    workspaceFileWatches: watches,
    declaresWorkspaceFileEvents: false
  })
  const refused = await callHost(undeclared, 'workspaceFiles.watchStart', {
    workspaceId: 'workspace-1'
  })
  expect(refused).toMatchObject({ ok: false, code: 'not_permitted' })
  expect(runtimeCalls).toEqual([])
  expect(watches.hasPluginWatches(PLUGIN)).toBe(false)
})

it.each(['.git', 'node_modules/pkg'])(
  'refuses a watch prefix inside the ignored directory %s',
  async (watchPrefix) => {
    const runtimeCalls: Call[] = []
    const watches = new PluginWorkspaceFileWatches(() => {
      throw new Error('an ignored prefix must not deliver events')
    })
    const hostServices = services(runtimeCalls, [], {
      runtime: (method) => (method === 'worktree.show' ? localRoute('/tmp') : undefined),
      watchRuntimeFiles: async () => undefined,
      workspaceFileWatches: watches,
      declaresWorkspaceFileEvents: true
    })
    const result = await callHost(hostServices, 'workspaceFiles.watchStart', {
      workspaceId: 'workspace-1',
      watchPrefix
    })
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(runtimeCalls).toEqual([])
    expect(watches.hasPluginWatches(PLUGIN)).toBe(false)
  }
)

it('starts a default-prefix watch, returns a watchId and stops delivering after watchStop', async () => {
  const root = await temporaryRoot()
  vi.useFakeTimers()
  const events: { pluginId: string; workspaceId: string; relativePath: string; kind: string }[] = []
  const watches = new PluginWorkspaceFileWatches((pluginId, event) => {
    events.push({ pluginId, ...event })
  })
  let emit: ((event: unknown) => void) | undefined
  const hostServices = services([], [], {
    runtime: (method) => (method === 'worktree.show' ? localRoute(root) : undefined),
    watchRuntimeFiles: (_route, onEvent, signal) => {
      emit = onEvent
      onEvent({ type: 'root', rootPath: root })
      onEvent({ type: 'ready' })
      return new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
    },
    workspaceFileWatches: watches,
    declaresWorkspaceFileEvents: true
  })

  const started = await callHost(hostServices, 'workspaceFiles.watchStart', {
    workspaceId: 'workspace-1'
  })
  expect(started).toMatchObject({ ok: true })
  if (!started.ok) {
    throw new Error('watchStart failed')
  }
  const { watchId } = watchStartResult.parse(started.value)
  expect(watches.hasPluginWatches(PLUGIN)).toBe(true)
  emit?.({
    type: 'changed',
    events: [
      { kind: 'update', absolutePath: join(root, '.orca-board/card.md') },
      { kind: 'update', absolutePath: join(root, 'outside.md') }
    ]
  })
  await vi.advanceTimersByTimeAsync(150)
  expect(events).toEqual([
    {
      pluginId: PLUGIN,
      workspaceId: 'workspace-1',
      relativePath: '.orca-board/card.md',
      kind: 'update'
    }
  ])

  const stopped = await callHost(hostServices, 'workspaceFiles.watchStop', { watchId })
  expect(stopped).toEqual({ ok: true, value: { ok: true } })
  expect(watches.hasPluginWatches(PLUGIN)).toBe(false)
  emit?.({
    type: 'changed',
    events: [{ kind: 'create', absolutePath: join(root, '.orca-board/after.md') }]
  })
  await vi.advanceTimersByTimeAsync(500)
  expect(events).toHaveLength(1)
})
