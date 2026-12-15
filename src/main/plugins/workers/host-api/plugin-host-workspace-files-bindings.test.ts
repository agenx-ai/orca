import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../shared/file-access/files-runtime-capabilities'
import {
  FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
  FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY
} from '../../../../shared/file-write/file-write-disk-precondition'
import {
  STAGED_FILE_SAVE_RUNTIME_CAPABILITY,
  STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY
} from '../../../../shared/file-write/staged-file-save'
import { REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES } from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import {
  PLUGIN_WORKSPACE_DIR_ENTRY_LIMIT,
  PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES,
  PLUGIN_WORKSPACE_FILE_TEXT_CHUNK_BYTES,
  PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES,
  PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES
} from '../../../../shared/plugins/workers/plugin-host-api-workspace-files'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { executePluginHostCall } from './plugin-host-methods'
import { bindPluginHostServices } from './plugin-host-service-bindings'
import type { PluginRuntimeRpc } from './plugin-host-runtime-call'
import type { PluginHostCallScope } from './plugin-host-call-scope'

const READ: PluginCapabilityKind[] = ['files:read']
const BOTH: PluginCapabilityKind[] = ['files:read', 'files:write']
const PLUGIN = 'test.files'

const temporaryDirectories: string[] = []

afterEach(async () => {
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

const chunkRange = z.object({ offset: z.number(), length: z.number() })
const chunkOffset = z.object({ offset: z.number() })
const base64ReadResult = z.object({ contentBase64: z.string() })

function services(
  runtimeCalls: Call[],
  environmentCalls: Call[],
  handlers: {
    runtime?: (method: string, params: unknown) => unknown
    environment?: (method: string, params: unknown) => unknown
  } = {}
) {
  const callRuntime: PluginRuntimeRpc = async (method, params, options) => {
    runtimeCalls.push({ method, params, options })
    return handlers.runtime ? handlers.runtime(method, params) : undefined
  }
  return bindPluginHostServices({
    pluginsDataDir: '',
    delegate: {
      callRuntime,
      callRuntimeEnvironment: async (environmentId, method, params, options) => {
        environmentCalls.push({ method, params, options })
        const result = handlers.environment ? handlers.environment(method, params) : undefined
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
  grantedCapabilities: PluginCapabilityKind[] = BOTH,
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

/** The remote runtime answers one workspace file as chunks of `chunkSize` bytes. */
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

const STAGED_TEXT_CAPABILITIES = [
  FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
  FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
  FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY,
  STAGED_FILE_SAVE_RUNTIME_CAPABILITY,
  REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY
]

const UPLOAD_CAPABILITIES = [
  FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
  STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY,
  REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY
]

it('requires the files capabilities and offers the methods to workers only', async () => {
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [])

  const denied = await callHost(
    hostServices,
    'workspaceFiles.read',
    { workspaceId: 'w', relativePath: 'a.md' },
    ['workspace:read']
  )
  expect(denied).toMatchObject({ ok: false, code: 'capability_denied' })
  expect(runtimeCalls).toEqual([])

  const frame = await executePluginHostCall({
    pluginId: PLUGIN,
    method: 'workspaceFiles.read',
    params: { workspaceId: 'w', relativePath: 'a.md' },
    surface: 'panel',
    grantedCapabilities: READ,
    services: hostServices,
    scope: { assertActive: () => undefined }
  })
  expect(frame).toMatchObject({ ok: false, code: 'not_permitted' })
})

it('reads a whole local text file through chunks and signs exactly what it returns', async () => {
  const root = await temporaryRoot()
  const content = `${'a'.repeat(700 * 1024)}\r\n行尾`
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: (method, params) =>
      method === 'worktree.show'
        ? localRoute(root)
        : chunkedFileHandler(Buffer.from(content))(method, params)
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'workspace-1',
    relativePath: 'notes/kanban.md'
  })
  expect(result).toEqual({
    ok: true,
    value: { content, signature: getDiskBaselineSignature(content) }
  })
  const offsets = runtimeCalls
    .filter((call) => call.method === 'files.readChunk')
    .map((call) => chunkOffset.parse(call.params).offset)
  expect(offsets).toEqual([0, PLUGIN_WORKSPACE_FILE_TEXT_CHUNK_BYTES])
  expect(environmentCalls).toEqual([])
})

it.each(['changed', 'missing', 'not-utf8'] as const)(
  'reports a %s disk conflict instead of overwriting',
  async (conflict) => {
    const root = await temporaryRoot()
    const runtimeCalls: Call[] = []
    const hostServices = services(runtimeCalls, [], {
      runtime: (method) => {
        if (method === 'worktree.show') {
          return localRoute(root)
        }
        if (method === 'files.writeIfUnchanged') {
          return { ok: false, diskConflict: conflict }
        }
        return undefined
      }
    })

    const result = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
      workspaceId: 'workspace-1',
      relativePath: 'kanban.md',
      content: 'next',
      expectedSignature: 'aaaa-bbbb-1'
    })
    expect(result).toEqual({ ok: true, value: { ok: false, conflict } })
    const write = runtimeCalls.find((call) => call.method === 'files.writeIfUnchanged')
    expect(write?.params).toMatchObject({
      diskPrecondition: { expectedSignature: 'aaaa-bbbb-1', requireLosslessUtf8: true },
      expectedExecutionHostId: 'local'
    })
  }
)

it('refuses a paired server without the lossless write capability', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) =>
      method === 'status.get'
        ? {
            capabilities: [
              FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
              FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY
            ]
          }
        : undefined
  })

  const result = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content: 'next',
    expectedSignature: 'aaaa-bbbb-1'
  })
  expect(result).toMatchObject({ ok: false, code: 'unavailable' })
  expect(environmentCalls.map((call) => call.method)).toEqual(['status.get'])
})

it('refuses a mutation on a paired server without mutation ownership', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) => (method === 'status.get' ? { capabilities: [] } : undefined)
  })

  const result = await callHost(hostServices, 'workspaceFiles.createDir', {
    workspaceId: 'workspace-1',
    relativePath: 'pages'
  })
  expect(result).toMatchObject({ ok: false, code: 'unavailable' })
  expect(environmentCalls.map((call) => call.method)).toEqual(['status.get'])
})

it('refuses a staged text save without shared control before opening the save', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) =>
      method === 'status.get'
        ? {
            capabilities: [
              FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
              FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
              FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY,
              STAGED_FILE_SAVE_RUNTIME_CAPABILITY
            ]
          }
        : undefined
  })
  const content = 'a'.repeat(REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES)

  const result = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content,
    expectedSignature: 'aaaa-bbbb-1'
  })
  expect(result).toMatchObject({ ok: false, code: 'unavailable' })
  expect(environmentCalls.map((call) => call.method)).toEqual(['status.get'])
})

it('stages a text save too large for one remote request and keeps the disk precondition', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) => {
      if (method === 'status.get') {
        return { capabilities: STAGED_TEXT_CAPABILITIES }
      }
      if (method === 'files.saveBegin') {
        return { saveId: '11111111-1111-4111-8111-111111111111' }
      }
      if (method === 'files.saveCommit') {
        return { ok: false, diskConflict: 'changed' }
      }
      return { ok: true }
    }
  })
  const content = 'a'.repeat(REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES)

  const result = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content,
    expectedSignature: 'aaaa-bbbb-1'
  })
  expect(result).toEqual({ ok: true, value: { ok: false, conflict: 'changed' } })
  expect(environmentCalls.map((call) => call.method)).toEqual([
    'status.get',
    'files.saveBegin',
    'files.saveChunk',
    'files.saveChunk',
    'files.saveCommit'
  ])
  const commit = environmentCalls.find((call) => call.method === 'files.saveCommit')
  expect(commit?.params).toMatchObject({
    diskPrecondition: { expectedSignature: 'aaaa-bbbb-1', requireLosslessUtf8: true }
  })
})

it('aborts a failed staged save without the aborted signal or an approval recheck', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  let active = true
  const scope: PluginHostCallScope = {
    assertActive: () => {
      if (!active) {
        throw new Error('plugin is no longer enabled')
      }
    },
    signal: new AbortController().signal
  }
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) => {
      if (method === 'status.get') {
        return { capabilities: STAGED_TEXT_CAPABILITIES }
      }
      if (method === 'files.saveBegin') {
        active = false
        return { saveId: '11111111-1111-4111-8111-111111111111' }
      }
      return { ok: true }
    }
  })
  const content = 'a'.repeat(REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES)

  const result = await callHost(
    hostServices,
    'workspaceFiles.writeIfUnchanged',
    {
      workspaceId: 'workspace-1',
      relativePath: 'kanban.md',
      content,
      expectedSignature: 'aaaa-bbbb-1'
    },
    BOTH,
    scope
  )
  expect(result).toMatchObject({ ok: false })
  expect(environmentCalls.map((call) => call.method)).toEqual([
    'status.get',
    'files.saveBegin',
    'files.saveAbort'
  ])
  const abort = environmentCalls.find((call) => call.method === 'files.saveAbort')
  expect(abort?.options).toBeUndefined()
})

it('aborts a failed local upload through the raw runtime without a signal', async () => {
  const root = await temporaryRoot()
  const runtimeCalls: Call[] = []
  let active = true
  const scope: PluginHostCallScope = {
    assertActive: () => {
      if (!active) {
        throw new Error('plugin is no longer enabled')
      }
    },
    signal: new AbortController().signal
  }
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) => {
      if (method === 'worktree.show') {
        return localRoute(root)
      }
      if (method === 'files.uploadBegin') {
        active = false
        return { saveId: '00000000-0000-4000-8000-000000000000' }
      }
      return { ok: true }
    }
  })
  const bytes = Buffer.alloc(1024, 7)

  const result = await callHost(
    hostServices,
    'workspaceFiles.writeBase64',
    {
      workspaceId: 'workspace-1',
      relativePath: 'assets/picture.png',
      contentBase64: bytes.toString('base64')
    },
    BOTH,
    scope
  )
  expect(result).toMatchObject({ ok: false })
  const abort = runtimeCalls.find((call) => call.method === 'files.saveAbort')
  expect(abort).toBeDefined()
  expect(abort?.options).toBeUndefined()
})

it.each(['../outside.md', '/etc/passwd', '', 'a//b', 'a/../b', 'C:/x', 'a\\b'])(
  'rejects the unsafe relative path %j before reaching a host',
  async (relativePath) => {
    const runtimeCalls: Call[] = []
    const hostServices = services(runtimeCalls, [])
    const result = await callHost(hostServices, 'workspaceFiles.read', {
      workspaceId: 'workspace-1',
      relativePath
    })
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(runtimeCalls).toEqual([])
  }
)

it.skipIf(process.platform === 'win32')(
  'refuses a local symlink that resolves outside the selected workspace',
  async () => {
    const root = await temporaryRoot()
    const outside = await temporaryRoot()
    await writeFile(join(outside, 'secret.txt'), 'secret')
    await symlink(outside, join(root, 'escape'))
    const runtimeCalls: Call[] = []
    const hostServices = services(runtimeCalls, [], {
      runtime: (method) => (method === 'worktree.show' ? localRoute(root) : undefined)
    })

    const result = await callHost(hostServices, 'workspaceFiles.read', {
      workspaceId: 'workspace-1',
      relativePath: 'escape/secret.txt'
    })
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show'])
  }
)

it('refuses a text file above the complete-read limit before reading chunks', async () => {
  const root = await temporaryRoot()
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) =>
      method === 'worktree.show'
        ? localRoute(root)
        : method === 'files.stat'
          ? { size: PLUGIN_WORKSPACE_FILE_TEXT_MAX_BYTES + 1, isDirectory: false }
          : undefined
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'workspace-1',
    relativePath: 'big.md'
  })
  expect(result).toMatchObject({ ok: false, code: 'too_large' })
  expect(runtimeCalls.map((call) => call.method)).not.toContain('files.readChunk')
})

it('refuses bytes that do not round-trip as UTF-8', async () => {
  const root = await temporaryRoot()
  const invalid = Buffer.from([0xc3, 0x28])
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) =>
      method === 'worktree.show'
        ? localRoute(root)
        : method === 'files.stat'
          ? { size: invalid.length, isDirectory: false }
          : method === 'files.readChunk'
            ? { contentBase64: invalid.toString('base64'), bytesRead: invalid.length, eof: true }
            : undefined
  })

  const result = await callHost(hostServices, 'workspaceFiles.read', {
    workspaceId: 'workspace-1',
    relativePath: 'bad.md'
  })
  expect(result).toMatchObject({
    ok: false,
    code: 'action_failed',
    error: expect.stringContaining('UTF-8')
  })
})

it('caps every base64 read chunk at 128 KiB of raw bytes', async () => {
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [])
  const result = await callHost(hostServices, 'workspaceFiles.readBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'image.png',
    offset: 0,
    length: PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES + 1
  })
  expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
  expect(runtimeCalls).toEqual([])
})

it('keeps a default base64 read reply inside the worker post budget', async () => {
  const raw = Buffer.alloc(PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES, 1)
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method, params) => {
      if (method !== 'files.readChunk') {
        return undefined
      }
      expect(params).toMatchObject({ length: PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES })
      return { contentBase64: raw.toString('base64'), bytesRead: raw.length, eof: true }
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.readBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'image.png',
    offset: 0
  })
  expect(result).toMatchObject({ ok: true })
  const value = result.ok ? base64ReadResult.parse(result.value) : null
  expect(Buffer.from(value?.contentBase64 ?? '', 'base64').length).toBe(raw.length)
  expect(value?.contentBase64.length ?? 0).toBeLessThan(192 * 1024)
})

it('uploads a paired-server file in chunks and commits it once', async () => {
  const bytes = Buffer.alloc(400 * 1024, 7)
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) => {
      if (method === 'status.get') {
        return { capabilities: UPLOAD_CAPABILITIES }
      }
      if (method === 'files.uploadBegin') {
        return { saveId: '00000000-0000-4000-8000-000000000000' }
      }
      return { ok: true }
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.writeBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'assets/picture.png',
    contentBase64: bytes.toString('base64')
  })
  expect(result).toEqual({ ok: true, value: { ok: true } })
  expect(environmentCalls.map((call) => call.method)).toEqual([
    'status.get',
    'files.uploadBegin',
    'files.saveChunk',
    'files.saveChunk',
    'files.uploadCommit'
  ])
  const offsets = environmentCalls
    .filter((call) => call.method === 'files.saveChunk')
    .map((call) => chunkOffset.parse(call.params).offset)
  expect(offsets).toEqual([0, 384 * 1024])
})

it('refuses an upload without shared control before opening it', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) =>
      method === 'status.get'
        ? {
            capabilities: [
              FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY,
              STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY
            ]
          }
        : { ok: true }
  })
  const bytes = Buffer.alloc(1024, 7)

  const result = await callHost(hostServices, 'workspaceFiles.writeBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'assets/picture.png',
    contentBase64: bytes.toString('base64')
  })
  expect(result).toMatchObject({ ok: false, code: 'unavailable' })
  expect(environmentCalls.map((call) => call.method)).toEqual(['status.get'])
})

it.each([1, 2])('refuses a base64 write %i bytes above 5 MiB as too_large', async (extra) => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method) =>
      method === 'status.get' ? { capabilities: UPLOAD_CAPABILITIES } : { ok: true }
  })
  const oversized = Buffer.alloc(PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES + extra)

  const result = await callHost(hostServices, 'workspaceFiles.writeBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'assets/huge.png',
    contentBase64: oversized.toString('base64')
  })
  expect(result).toMatchObject({ ok: false, code: 'too_large' })
  expect(environmentCalls.map((call) => call.method)).not.toContain('files.uploadBegin')
})

it('returns only workspace-relative Markdown paths', async () => {
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: () => runtimeRoute(),
    environment: (method) => {
      if (method === 'files.listMarkdownDocuments') {
        return [
          {
            filePath: '/remote/workspace/docs/design.md',
            relativePath: 'docs/design.md',
            basename: 'design.md',
            name: 'design'
          }
        ]
      }
      return undefined
    }
  })

  const documents = await callHost(hostServices, 'workspaceFiles.listMarkdownDocuments', {
    workspaceId: 'workspace-1'
  })
  expect(documents).toEqual({
    ok: true,
    value: {
      documents: [{ relativePath: 'docs/design.md', basename: 'design.md', name: 'design' }]
    }
  })
  expect(JSON.stringify(documents)).not.toContain('/remote/workspace')
})

it('lists a paged folder and marks more entries as truncated', async () => {
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method, params) => {
      if (method !== 'files.readDir') {
        return undefined
      }
      expect(params).toMatchObject({ limit: PLUGIN_WORKSPACE_DIR_ENTRY_LIMIT })
      return {
        entries: [{ name: 'docs', isDirectory: true, isSymlink: false }],
        total: 6000,
        hasMore: true
      }
    }
  })

  const entries = await callHost(hostServices, 'workspaceFiles.readDir', {
    workspaceId: 'workspace-1',
    relativePath: ''
  })
  expect(entries).toEqual({
    ok: true,
    value: { entries: [{ name: 'docs', isDirectory: true, isSymlink: false }], truncated: true }
  })
})

it('accepts an older host that answers readDir with a bare array', async () => {
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: () => runtimeRoute(),
    environment: (method) => {
      if (method !== 'files.readDir') {
        return undefined
      }
      return [{ name: 'docs', isDirectory: true, isSymlink: false }]
    }
  })

  const entries = await callHost(hostServices, 'workspaceFiles.readDir', {
    workspaceId: 'workspace-1',
    relativePath: ''
  })
  expect(entries).toEqual({
    ok: true,
    value: { entries: [{ name: 'docs', isDirectory: true, isSymlink: false }], truncated: false }
  })
})

it('deletes an empty folder recursively and a file directly', async () => {
  const root = await temporaryRoot()
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) => {
      if (method === 'worktree.show') {
        return localRoute(root)
      }
      if (method === 'files.stat') {
        return { size: 0, isDirectory: true }
      }
      if (method === 'files.readDir') {
        return { entries: [], total: 0, hasMore: false }
      }
      return { ok: true }
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.delete', {
    workspaceId: 'workspace-1',
    relativePath: 'empty'
  })
  expect(result).toEqual({ ok: true, value: { ok: true } })
  const remove = runtimeCalls.find((call) => call.method === 'files.delete')
  expect(remove?.params).toMatchObject({ relativePath: 'empty', recursive: true })
})

it('refuses to delete a non-empty folder without recursion', async () => {
  const root = await temporaryRoot()
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) => {
      if (method === 'worktree.show') {
        return localRoute(root)
      }
      if (method === 'files.stat') {
        return { size: 0, isDirectory: true }
      }
      if (method === 'files.readDir') {
        return {
          entries: [{ name: 'keep.md', isDirectory: false, isSymlink: false }],
          total: 1,
          hasMore: false
        }
      }
      return { ok: true }
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.delete', {
    workspaceId: 'workspace-1',
    relativePath: 'docs'
  })
  expect(result).toMatchObject({ ok: false, code: 'conflict' })
  expect(runtimeCalls.map((call) => call.method)).not.toContain('files.delete')
})

it('deletes a file without listing its parent', async () => {
  const root = await temporaryRoot()
  const runtimeCalls: Call[] = []
  const hostServices = services(runtimeCalls, [], {
    runtime: (method) => {
      if (method === 'worktree.show') {
        return localRoute(root)
      }
      if (method === 'files.stat') {
        return { size: 12, isDirectory: false }
      }
      return { ok: true }
    }
  })

  const result = await callHost(hostServices, 'workspaceFiles.delete', {
    workspaceId: 'workspace-1',
    relativePath: 'old.md'
  })
  expect(result).toEqual({ ok: true, value: { ok: true } })
  expect(runtimeCalls.map((call) => call.method)).not.toContain('files.readDir')
  const remove = runtimeCalls.find((call) => call.method === 'files.delete')
  expect(remove?.params).toMatchObject({ relativePath: 'old.md', recursive: false })
})
