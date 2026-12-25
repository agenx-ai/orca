import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { FILE_MUTATION_OWNERSHIP_RUNTIME_CAPABILITY } from '../../../../shared/file-access/files-runtime-capabilities'
import {
  FILE_WRITE_DISK_PRECONDITION_RUNTIME_CAPABILITY,
  FILE_WRITE_IDENTICAL_RUNTIME_CAPABILITY
} from '../../../../shared/file-write/file-write-disk-precondition'
import {
  STAGED_FILE_SAVE_CHUNK_BYTES,
  STAGED_FILE_SAVE_LIMITS,
  STAGED_FILE_SAVE_RUNTIME_CAPABILITY,
  STAGED_FILE_UPLOAD_RUNTIME_CAPABILITY
} from '../../../../shared/file-write/staged-file-save'
import { REMOTE_RUNTIME_SHARED_CONTROL_CAPABILITY } from '../../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES } from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import {
  PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES,
  PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES
} from '../../../../shared/plugins/workers/plugin-host-api-workspace-files'
import { FileWriteIfUnchanged } from '../../../../shared/rpc-contract/filesystem/files-mutation-params'
import {
  FileSaveAbort,
  FileSaveBegin,
  FileSaveChunk,
  FileSaveCommit
} from '../../../../shared/rpc-contract/filesystem/files-staged-save-params'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { writeLocalTextFileWithDiskPrecondition } from '../../../filesystem/local-file-io/local-disk-write-precondition'
import { StagedFileSaves } from '../../../runtime/files/staged-file-saves'
import { executePluginHostCall } from './plugin-host-methods'
import { bindPluginHostServices } from './plugin-host-service-bindings'
import type { PluginRuntimeRpc } from './plugin-host-runtime-call'
import type { PluginHostCallScope } from './plugin-host-call-scope'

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
const base64ChunkResult = z.object({
  contentBase64: z.string(),
  bytesRead: z.number(),
  eof: z.boolean()
})
const uploadCommitParams = z.object({ saveId: z.string() })
const STAGED_OWNER = 'plugin-worker'
const STAGED_PID = 4242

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

function stagedEnvironment(
  root: string,
  stagingRoot: string,
  capabilities: readonly string[],
  limits: Partial<typeof STAGED_FILE_SAVE_LIMITS> = {}
) {
  const saves = new StagedFileSaves({
    stagingDir: () => stagingRoot,
    limits: { ...STAGED_FILE_SAVE_LIMITS, ...limits },
    pid: STAGED_PID,
    ownerLiveness: () => ({ status: 'live' })
  })
  const target = (relativePath: string) => {
    const path = join(root, relativePath)
    return { requestedPath: path, realPath: path }
  }
  return {
    saves,
    target,
    async handler(method: string, params: unknown): Promise<unknown> {
      if (method === 'status.get') {
        return { capabilities: [...capabilities] }
      }
      if (method === 'files.saveBegin') {
        const parsed = FileSaveBegin.parse(params)
        return saves.begin(STAGED_OWNER, target(parsed.relativePath), parsed.totalBytes, 'save')
      }
      if (method === 'files.uploadBegin') {
        const parsed = FileSaveBegin.parse(params)
        return saves.begin(STAGED_OWNER, target(parsed.relativePath), parsed.totalBytes, 'upload')
      }
      if (method === 'files.saveChunk') {
        const parsed = FileSaveChunk.parse(params)
        await saves.append(
          STAGED_OWNER,
          parsed.saveId,
          parsed.offset,
          Buffer.from(parsed.contentBase64, 'base64')
        )
        return { ok: true }
      }
      if (method === 'files.saveCommit') {
        const parsed = FileSaveCommit.parse(params)
        return saves.commit(
          STAGED_OWNER,
          parsed.saveId,
          parsed.diskPrecondition,
          async (path) => path
        )
      }
      if (method === 'files.uploadCommit') {
        const parsed = uploadCommitParams.parse(params)
        await saves.commitUpload(STAGED_OWNER, parsed.saveId, async (path) => path)
        return { ok: true }
      }
      if (method === 'files.saveAbort') {
        const parsed = FileSaveAbort.parse(params)
        await saves.abort(STAGED_OWNER, parsed.saveId)
        return { ok: true }
      }
      return { ok: true }
    }
  }
}

async function stagedTempFiles(stagingRoot: string): Promise<string[]> {
  try {
    return await readdir(join(stagingRoot, String(STAGED_PID)))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return []
    }
    throw error
  }
}

it('resolves real disk conflicts without overwriting and saves when the signature matches', async () => {
  const root = await temporaryRoot()
  const filePath = join(root, 'kanban.md')
  await writeFile(filePath, 'original')
  const hostServices = services([], [], {
    runtime: (method, params) => {
      if (method === 'worktree.show') {
        return localRoute(root)
      }
      if (method === 'files.writeIfUnchanged') {
        const parsed = FileWriteIfUnchanged.parse(params)
        return writeLocalTextFileWithDiskPrecondition(
          join(root, parsed.relativePath),
          parsed.content,
          parsed.diskPrecondition
        )
      }
      return undefined
    }
  })

  await writeFile(filePath, 'external')
  const changed = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content: 'next',
    expectedSignature: getDiskBaselineSignature('original')
  })
  expect(changed).toEqual({ ok: true, value: { ok: false, conflict: 'changed' } })
  expect(await readFile(filePath, 'utf8')).toBe('external')

  await rm(filePath)
  const missing = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content: 'next',
    expectedSignature: getDiskBaselineSignature('external')
  })
  expect(missing).toEqual({ ok: true, value: { ok: false, conflict: 'missing' } })
  await expect(readFile(filePath)).rejects.toMatchObject({ code: 'ENOENT' })

  const nonUtf8 = Buffer.from([0x61, 0x00, 0x62])
  await writeFile(filePath, nonUtf8)
  const notUtf8 = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content: 'next',
    expectedSignature: getDiskBaselineSignature(nonUtf8.toString('utf8'))
  })
  expect(notUtf8).toEqual({ ok: true, value: { ok: false, conflict: 'not-utf8' } })
  const untouched = await readFile(filePath)
  expect(untouched.length).toBe(nonUtf8.length)
  expect(untouched.equals(nonUtf8)).toBe(true)

  await writeFile(filePath, 'current')
  const saved = await callHost(hostServices, 'workspaceFiles.writeIfUnchanged', {
    workspaceId: 'workspace-1',
    relativePath: 'kanban.md',
    content: 'updated',
    expectedSignature: getDiskBaselineSignature('current')
  })
  expect(saved).toEqual({ ok: true, value: { ok: true } })
  expect(await readFile(filePath, 'utf8')).toBe('updated')
})

it('reads an image from non-zero offsets and reports the final eof and bytesRead', async () => {
  const raw = Buffer.alloc(PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES * 2 + 12_345)
  for (let index = 0; index < raw.length; index++) {
    raw[index] = (index * 17 + 3) % 256
  }
  const runtimeCalls: Call[] = []
  const environmentCalls: Call[] = []
  const hostServices = services(runtimeCalls, environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: chunkedFileHandler(raw)
  })
  const chunks: { contentBase64: string; bytesRead: number; eof: boolean }[] = []
  let offset = 0
  for (;;) {
    const reply = await callHost(hostServices, 'workspaceFiles.readBase64', {
      workspaceId: 'workspace-1',
      relativePath: 'image.png',
      offset
    })
    expect(reply).toMatchObject({ ok: true })
    if (!reply.ok) {
      throw new Error('base64 read failed')
    }
    const chunk = base64ChunkResult.parse(reply.value)
    chunks.push(chunk)
    offset += chunk.bytesRead
    if (chunk.eof) {
      break
    }
  }

  expect(chunks.map((chunk) => chunk.bytesRead)).toEqual([
    PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES,
    PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES,
    12_345
  ])
  expect(chunks.map((chunk) => chunk.eof)).toEqual([false, false, true])
  const joined = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.contentBase64, 'base64')))
  expect(joined.equals(raw)).toBe(true)
  expect(environmentCalls.map((call) => chunkOffset.parse(call.params).offset)).toEqual([
    0,
    PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES,
    2 * PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES
  ])
  expect(
    environmentCalls.every(
      (call) =>
        chunkRange.parse(call.params).length === PLUGIN_WORKSPACE_FILE_READ_BASE64_MAX_CHUNK_BYTES
    )
  ).toBe(true)
})

it('uploads exactly 5 MiB in staged chunks and writes the same bytes to disk', async () => {
  const root = await temporaryRoot()
  const stagingRoot = await temporaryRoot()
  await mkdir(join(root, 'assets'))
  const staged = stagedEnvironment(root, stagingRoot, UPLOAD_CAPABILITIES)
  const environmentCalls: Call[] = []
  const hostServices = services([], environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method, params) => staged.handler(method, params)
  })
  const bytes = Buffer.alloc(PLUGIN_WORKSPACE_FILE_WRITE_BASE64_MAX_BYTES)
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = index % 251
  }

  const result = await callHost(hostServices, 'workspaceFiles.writeBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'assets/exactly.bin',
    contentBase64: bytes.toString('base64')
  })
  expect(result).toEqual({ ok: true, value: { ok: true } })
  const chunkCalls = environmentCalls.filter((call) => call.method === 'files.saveChunk')
  expect(chunkCalls.map((call) => chunkOffset.parse(call.params).offset)).toEqual(
    Array.from(
      { length: Math.ceil(bytes.length / STAGED_FILE_SAVE_CHUNK_BYTES) },
      (_, index) => index * STAGED_FILE_SAVE_CHUNK_BYTES
    )
  )
  expect(environmentCalls.filter((call) => call.method === 'files.uploadBegin')).toHaveLength(1)
  expect(environmentCalls.filter((call) => call.method === 'files.uploadCommit')).toHaveLength(1)
  const savedBytes = await readFile(join(root, 'assets', 'exactly.bin'))
  expect(savedBytes.length).toBe(bytes.length)
  expect(savedBytes.equals(bytes)).toBe(true)
  expect(await stagedTempFiles(stagingRoot)).toEqual([])
})

it('removes a real staged text temp and lease on cancellation without replacing the target', async () => {
  const root = await temporaryRoot()
  const stagingRoot = await temporaryRoot()
  await writeFile(join(root, 'kanban.md'), 'keep me')
  const staged = stagedEnvironment(root, stagingRoot, STAGED_TEXT_CAPABILITIES, {
    maxSavesPerConnection: 1
  })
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
  const hostServices = services([], environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method, params) => {
      if (method === 'files.saveChunk') {
        active = false
      }
      return staged.handler(method, params)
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
    'files.saveChunk',
    'files.saveAbort'
  ])
  const abort = environmentCalls.find((call) => call.method === 'files.saveAbort')
  expect(abort?.options).toBeUndefined()
  expect(await stagedTempFiles(stagingRoot)).toEqual([])
  expect(await readFile(join(root, 'kanban.md'), 'utf8')).toBe('keep me')
  const next = await staged.saves.begin(STAGED_OWNER, staged.target('other.md'), 1, 'save')
  await staged.saves.abort(STAGED_OWNER, next.saveId)
})

it('removes a real staged upload temp and lease when a chunk fails, leaving no target file', async () => {
  const root = await temporaryRoot()
  const stagingRoot = await temporaryRoot()
  await mkdir(join(root, 'assets'))
  const staged = stagedEnvironment(root, stagingRoot, UPLOAD_CAPABILITIES, {
    maxSavesPerConnection: 1
  })
  const environmentCalls: Call[] = []
  let chunks = 0
  const hostServices = services([], environmentCalls, {
    runtime: () => runtimeRoute(),
    environment: (method, params) => {
      if (method === 'files.saveChunk') {
        chunks += 1
        if (chunks === 2) {
          throw new Error('disk full')
        }
      }
      return staged.handler(method, params)
    }
  })
  const bytes = Buffer.alloc(600 * 1024, 9)

  const result = await callHost(hostServices, 'workspaceFiles.writeBase64', {
    workspaceId: 'workspace-1',
    relativePath: 'assets/picture.png',
    contentBase64: bytes.toString('base64')
  })
  expect(result).toMatchObject({ ok: false })
  expect(environmentCalls.map((call) => call.method)).toEqual([
    'status.get',
    'files.uploadBegin',
    'files.saveChunk',
    'files.saveChunk',
    'files.saveAbort'
  ])
  const abort = environmentCalls.find((call) => call.method === 'files.saveAbort')
  expect(abort?.options).toBeUndefined()
  expect(await stagedTempFiles(stagingRoot)).toEqual([])
  await expect(readFile(join(root, 'assets', 'picture.png'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  const next = await staged.saves.begin(STAGED_OWNER, staged.target('assets/next.png'), 1, 'upload')
  await staged.saves.abort(STAGED_OWNER, next.saveId)
})
