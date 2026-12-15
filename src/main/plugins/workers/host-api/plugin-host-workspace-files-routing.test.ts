import { expect, it } from 'vitest'
import { z } from 'zod'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { executePluginHostCall } from './plugin-host-methods'
import { bindPluginHostServices } from './plugin-host-service-bindings'
import type { PluginRuntimeRpc } from './plugin-host-runtime-call'

const BOTH: PluginCapabilityKind[] = ['files:read', 'files:write']
const PLUGIN = 'test.files'

function runtimeRoute(environmentId = 'environment-1') {
  return {
    worktree: {
      id: 'workspace-1',
      path: '/remote/workspace',
      hostId: `runtime:${encodeURIComponent(environmentId)}`
    }
  }
}

function selectorNotFoundError(): Error {
  return Object.assign(new Error('selector_not_found'), { code: 'selector_not_found' })
}

type Call = { method: string; params: unknown; options?: unknown; environmentId?: string }

const chunkRange = z.object({ offset: z.number(), length: z.number() })
const worktreeParams = z.object({ worktree: z.string() })
const environmentCallOptions = z.object({
  expectedEnvironmentRuntimeId: z.string().optional(),
  timeoutMs: z.number().optional()
})

function services(
  runtimeCalls: Call[],
  environmentCalls: Call[],
  handlers: {
    runtime?: (method: string, params: unknown) => unknown
    environment?: (method: string, params: unknown, environmentId: string) => unknown
  } = {},
  environmentIds: string[] = ['environment-1']
) {
  const callRuntime: PluginRuntimeRpc = async (method, params, options) => {
    runtimeCalls.push({ method, params, options })
    return handlers.runtime ? handlers.runtime(method, params) : undefined
  }
  return bindPluginHostServices({
    pluginsDataDir: '',
    delegate: {
      callRuntime,
      listRuntimeEnvironments: async () => environmentIds.map((id) => ({ id })),
      callRuntimeEnvironment: async (environmentId, method, params, options) => {
        environmentCalls.push({ method, params, options, environmentId })
        const result = handlers.environment
          ? handlers.environment(method, params, environmentId)
          : undefined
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

function callHost(hostServices: ReturnType<typeof services>, method: string, params: unknown) {
  return executePluginHostCall({
    pluginId: PLUGIN,
    method,
    params,
    surface: 'worker',
    grantedCapabilities: BOTH,
    services: hostServices,
    audit: { record: async () => undefined },
    scope: { assertActive: () => undefined, signal: new AbortController().signal }
  })
}

function chunkedFileHandler(content: Buffer) {
  return (method: string, params: unknown): unknown => {
    if (method === 'files.stat') {
      return { size: content.length, isDirectory: false }
    }
    if (method === 'files.readChunk') {
      const { offset, length } = chunkRange.parse(params)
      const end = Math.min(offset + length, content.length)
      return {
        contentBase64: content.subarray(offset, end).toString('base64'),
        bytesRead: end - offset,
        eof: end >= content.length
      }
    }
    return undefined
  }
}

it('routes a paired-server workspace through its runtime, not the desktop runtime', async () => {
  const content = 'from the paired server'
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: chunkedFileHandler(Buffer.from(content))
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'workspace-1',
    relativePath: 'board/kanban.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
  expect(environmentCalls.map((call) => call.method)).toEqual(['files.stat', 'files.readChunk'])
  expect(environmentCalls.map((call) => worktreeParams.parse(call.params).worktree)).toEqual([
    'id:workspace-1',
    'id:workspace-1'
  ])
})

it('routes through the paired runtime that owns a local-looking workspace', async () => {
  const content = 'owned by a paired server'
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method) =>
      method === 'worktree.show'
        ? {
            worktree: {
              id: 'workspace-1',
              path: '/local/workspace',
              hostId: 'local',
              runtimeOwnerEnvironmentId: 'environment-1'
            }
          }
        : undefined,
    environment: chunkedFileHandler(Buffer.from(content))
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'workspace-1',
    relativePath: 'board/kanban.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
  expect(environmentCalls.map((call) => call.method)).toEqual(['files.stat', 'files.readChunk'])
  expect(environmentCalls.map((call) => worktreeParams.parse(call.params).worktree)).toEqual([
    'id:workspace-1',
    'id:workspace-1'
  ])
})

it('finds a paired-only workspace by identity in the runtime environments and confirms it', async () => {
  const content = 'paired only'
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method) => {
      if (method === 'worktree.show') {
        throw selectorNotFoundError()
      }
      return undefined
    },
    environment: (method, params) => {
      if (method === 'worktree.ps') {
        expect(params).toEqual({ limit: 10000, supportsWorktreeVisibilitySourceDefaults: true })
        return { worktrees: [{ worktreeId: 'wt-1', worktreeInstanceId: 'instance-1' }] }
      }
      if (method === 'worktree.show') {
        expect(params).toMatchObject({ worktree: 'id:wt-1', matchFolderWorkspaces: true })
        return {
          worktree: {
            id: 'wt-1',
            path: '/remote/wt-1',
            hostId: 'local',
            instanceId: 'instance-1'
          }
        }
      }
      expect(worktreeParams.parse(params).worktree).toBe('id:wt-1')
      return chunkedFileHandler(Buffer.from(content))(method, params)
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'identity:wt2:local:instance-1',
    relativePath: 'board/kanban.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
  expect(environmentCalls.map((call) => call.method)).toEqual([
    'worktree.ps',
    'worktree.show',
    'files.stat',
    'files.readChunk'
  ])
})

it('forwards a runtime-host identity workspace as the server raw id', async () => {
  const content = 'runtime identity'
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method) => {
      if (method === 'worktree.show') {
        throw selectorNotFoundError()
      }
      return undefined
    },
    environment: (method, params) => {
      if (method === 'worktree.ps') {
        return { worktrees: [{ worktreeId: 'wt-1', worktreeInstanceId: 'instance-1' }] }
      }
      if (method === 'worktree.show') {
        return { worktree: { id: 'wt-1', path: '/remote/wt-1', hostId: 'local' } }
      }
      expect(worktreeParams.parse(params).worktree).toBe('id:wt-1')
      return chunkedFileHandler(Buffer.from(content))(method, params)
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'identity:wt2:runtime%3Aenv:instance-1',
    relativePath: 'board/kanban.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  expect(environmentCalls.map((call) => call.method)).toEqual([
    'worktree.ps',
    'worktree.show',
    'files.stat',
    'files.readChunk'
  ])
  expect(
    environmentCalls
      .filter((call) => call.method !== 'worktree.ps')
      .map((call) => worktreeParams.parse(call.params).worktree)
  ).toEqual(['id:wt-1', 'id:wt-1', 'id:wt-1'])
})

it('finds a paired folder workspace by its raw id in the runtime environments', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method) => {
      if (method === 'worktree.show') {
        throw selectorNotFoundError()
      }
      return undefined
    },
    environment: (method, params) => {
      if (method === 'worktree.ps') {
        return { worktrees: [{ worktreeId: 'folder:folder-1' }] }
      }
      if (method === 'worktree.show') {
        return { worktree: { id: 'folder:folder-1', path: '/remote/folder', hostId: 'local' } }
      }
      expect(worktreeParams.parse(params).worktree).toBe('id:folder:folder-1')
      return { entries: [], total: 0, hasMore: false }
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.readDir', {
    workspaceId: 'folder:folder-1',
    relativePath: ''
  })
  expect(result).toEqual({ ok: true, value: { entries: [], truncated: false } })
  expect(environmentCalls[1]).toMatchObject({
    method: 'worktree.show',
    params: { worktree: 'id:folder:folder-1', matchFolderWorkspaces: true }
  })
})

it('refuses a paired-only workspace no runtime environment holds', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method) => {
      if (method === 'worktree.show') {
        throw selectorNotFoundError()
      }
      return undefined
    },
    environment: (method) =>
      method === 'worktree.ps'
        ? { worktrees: [{ worktreeId: 'wt-1', worktreeInstanceId: 'another-instance' }] }
        : undefined
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'identity:wt2:local:instance-9',
    relativePath: 'a.md'
  })
  expect(result).toMatchObject({ ok: false, code: 'unavailable' })
  expect(environmentCalls.map((call) => call.method)).toEqual(['worktree.ps'])
})

it('scans every runtime environment and matches the one that holds the instance', async () => {
  const content = 'second environment'
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(
    runtimeCalls,
    environmentCalls,
    {
      runtime: (method) => {
        if (method === 'worktree.show') {
          throw selectorNotFoundError()
        }
        return undefined
      },
      environment: (method, params, environmentId) => {
        if (method === 'worktree.ps') {
          return environmentId === 'environment-2'
            ? { worktrees: [{ worktreeId: 'wt-2', worktreeInstanceId: 'instance-2' }] }
            : { worktrees: [{ worktreeId: 'wt-1', worktreeInstanceId: 'instance-1' }] }
        }
        expect(environmentId).toBe('environment-2')
        if (method === 'worktree.show') {
          return {
            worktree: {
              id: 'wt-2',
              path: '/remote/wt-2',
              hostId: 'local',
              instanceId: 'instance-2'
            }
          }
        }
        return chunkedFileHandler(Buffer.from(content))(method, params)
      }
    },
    ['environment-1', 'environment-2']
  )

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'identity:wt2:local:instance-2',
    relativePath: 'a.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  const confirmed = environmentCalls.filter((call) => call.method !== 'worktree.ps')
  expect(confirmed.map((call) => call.environmentId)).toEqual([
    'environment-2',
    'environment-2',
    'environment-2'
  ])
})

it('pins confirmations and file calls to the runtime that answered the scan', async () => {
  const content = 'pinned'
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method) => {
      if (method === 'worktree.show') {
        throw selectorNotFoundError()
      }
      return undefined
    },
    environment: (method, params) => {
      if (method === 'worktree.ps') {
        return { worktrees: [{ worktreeId: 'wt-3', worktreeInstanceId: 'instance-3' }] }
      }
      if (method === 'worktree.show') {
        return { worktree: { id: 'wt-3', path: '/remote/wt-3', hostId: 'local' } }
      }
      return chunkedFileHandler(Buffer.from(content))(method, params)
    }
  })

  await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'identity:wt2:local:instance-3',
    relativePath: 'a.md'
  })
  const confirmed = environmentCalls.filter((call) => call.method !== 'worktree.ps')
  expect(confirmed.map((call) => call.method)).toEqual([
    'worktree.show',
    'files.stat',
    'files.readChunk'
  ])
  for (const call of confirmed) {
    expect(environmentCallOptions.parse(call.options)).toMatchObject({
      expectedEnvironmentRuntimeId: 'environment-1'
    })
  }
})

it('keeps the identity form for a local route so same-id hosts stay distinct', async () => {
  const content = 'local identity'
  const runtimeCalls: Call[] = []
  const workspaceId = 'identity:wt2:local:instance-4'
  const hostServices = services(runtimeCalls, [], {
    runtime: (method, params) => {
      if (method === 'worktree.show') {
        return {
          worktree: { id: 'workspace-1', path: process.cwd(), hostId: 'local' }
        }
      }
      return chunkedFileHandler(Buffer.from(content))(method, params)
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId,
    relativePath: 'board/kanban.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  expect(runtimeCalls.map((call) => call.method)).toEqual([
    'worktree.show',
    'files.stat',
    'files.readChunk'
  ])
  expect(runtimeCalls.slice(1).map((call) => worktreeParams.parse(call.params).worktree)).toEqual([
    workspaceId,
    workspaceId
  ])
})

it('refuses an SSH workspace that no paired runtime owns', async () => {
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) =>
      method === 'worktree.show'
        ? { worktree: { id: 'w', path: '/srv/w', hostId: 'ssh:target' } }
        : undefined
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'w',
    relativePath: 'a.md'
  })
  expect(result).toMatchObject({ ok: false, code: 'unavailable' })
  expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
})
