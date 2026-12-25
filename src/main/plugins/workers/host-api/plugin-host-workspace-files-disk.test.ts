import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import {
  FileDelete,
  FileMutationOpen,
  FileRename
} from '../../../../shared/rpc-contract/filesystem/files-mutation-params'
import { FileDirRead, FileStat } from '../../../../shared/rpc-contract/filesystem/files-params'
import type { GitWorktreeInfo } from '../../../../shared/worktree/types'
import type { RuntimeStore } from '../../../runtime/construction/runtime-store-contract'
import { RuntimeFileMutations } from '../../../runtime/files/file-mutations'
import type { ResolvedRuntimeFileTarget } from '../../../runtime/files/file-target'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginRuntimeRpc } from './plugin-host-runtime-call'
import { bindPluginHostServices } from './plugin-host-service-bindings'

const BOTH: PluginCapabilityKind[] = ['files:read', 'files:write']
const PLUGIN = 'test.files'
const WORKSPACE_ID = 'workspace-1'
const WORKSPACE_SELECTOR = `id:${WORKSPACE_ID}`

type RuntimeCall = { method: string; params: unknown; options?: unknown }

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function temporaryDiskWorkspace(): Promise<string> {
  const base = process.env.TMPDIR ?? join(process.cwd(), '.tmp')
  await mkdir(base, { recursive: true })
  const rawDirectory = await mkdtemp(join(base, 'orca-workspace-files-disk-'))
  temporaryDirectories.push(rawDirectory)
  return realpath(rawDirectory)
}

function unusedStoreMethod(): never {
  throw new Error('unused store method')
}

function minimalRuntimeStore(workspaceDir: string): RuntimeStore {
  return {
    getRepos: () => [],
    getRepo: unusedStoreMethod,
    addRepo: unusedStoreMethod,
    updateRepo: unusedStoreMethod,
    getAllWorktreeMeta: () => ({}),
    getWorktreeMeta: unusedStoreMethod,
    setWorktreeMeta: unusedStoreMethod,
    setWorktreeMetaBatch: unusedStoreMethod,
    removeWorktreeMeta: unusedStoreMethod,
    getGitHubCache: unusedStoreMethod,
    getSettings: () => ({
      workspaceDir,
      nestWorkspaces: false,
      refreshLocalBaseRefOnWorktreeCreate: false,
      branchPrefix: '',
      branchPrefixCustom: ''
    })
  }
}

function resolvedLocalTarget(root: string): ResolvedRuntimeFileTarget {
  const git: GitWorktreeInfo = {
    path: root,
    head: '0000000000000000000000000000000000000000',
    branch: 'main',
    isBare: false,
    isMainWorktree: true
  }
  return {
    worktree: {
      ...git,
      id: WORKSPACE_ID,
      repoId: 'repo-1',
      hostId: LOCAL_EXECUTION_HOST_ID,
      displayName: WORKSPACE_ID,
      comment: '',
      linkedIssue: null,
      linkedPR: null,
      linkedLinearIssue: null,
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 0,
      lastActivityAt: 0,
      git
    },
    executionHostId: LOCAL_EXECUTION_HOST_ID
  }
}

function createDiskWorkspaceServices(root: string, runtimeCalls: RuntimeCall[]) {
  const store = minimalRuntimeStore(root)
  const target = resolvedLocalTarget(root)
  const mutations = new RuntimeFileMutations({
    requireStore: () => store,
    resolveRuntimeFileTarget: async (selector) => {
      if (selector !== WORKSPACE_SELECTOR) {
        throw new Error(`Unexpected worktree selector: ${selector}`)
      }
      return target
    }
  })

  const callRuntime: PluginRuntimeRpc = async (method, params, options) => {
    runtimeCalls.push({ method, params, options })
    if (method === 'worktree.show') {
      return { worktree: { id: WORKSPACE_ID, path: root, hostId: LOCAL_EXECUTION_HOST_ID } }
    }
    if (method === 'files.createDirNoClobber') {
      const parsed = FileMutationOpen.parse(params)
      return mutations.createFileExplorerDirNoClobber(
        parsed.worktree,
        parsed.relativePath,
        parsed.expectedSshConnectionGeneration,
        parsed.expectedSshTargetId,
        parsed.expectedExecutionHostId
      )
    }
    if (method === 'files.rename') {
      const parsed = FileRename.parse(params)
      return mutations.renameFileExplorerPath(
        parsed.worktree,
        parsed.oldRelativePath,
        parsed.newRelativePath,
        parsed.expectedSshConnectionGeneration,
        parsed.expectedSshTargetId,
        parsed.expectedExecutionHostId
      )
    }
    if (method === 'files.stat') {
      const parsed = FileStat.parse(params)
      const info = await stat(join(root, parsed.relativePath))
      return { size: info.size, isDirectory: info.isDirectory() }
    }
    if (method === 'files.readDir') {
      const parsed = FileDirRead.parse(params)
      const entries = await readdir(join(root, parsed.relativePath), { withFileTypes: true })
      const limit = parsed.limit ?? entries.length
      const page = entries.slice(0, limit).map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
        isSymlink: entry.isSymbolicLink()
      }))
      return { entries: page, total: entries.length, hasMore: entries.length > page.length }
    }
    if (method === 'files.delete') {
      const parsed = FileDelete.parse(params)
      return mutations.deleteFileExplorerPath(
        parsed.worktree,
        parsed.relativePath,
        parsed.recursive,
        parsed.expectedSshConnectionGeneration,
        parsed.expectedSshTargetId,
        parsed.expectedExecutionHostId
      )
    }
    throw new Error(`Unexpected runtime RPC method: ${method}`)
  }

  return bindPluginHostServices({
    pluginsDataDir: '',
    delegate: {
      callRuntime,
      resolveActiveWorktreeContext: async () => null,
      listTerminals: async () => ({ terminals: [] }),
      sendTerminal: async () => ({ accepted: false }),
      dispatchPluginNotification: async () => ({ delivered: false })
    }
  })
}

function callHost(
  hostServices: ReturnType<typeof createDiskWorkspaceServices>,
  method: string,
  params: unknown
) {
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

it('creates a directory on disk through runtime mutations without clobbering existing files or directories', async () => {
  const root = await temporaryDiskWorkspace()
  await mkdir(join(root, 'parent'))
  await mkdir(join(root, 'existing-dir'))
  await writeFile(join(root, 'existing-dir', 'keep.txt'), 'keep dir')
  await writeFile(join(root, 'existing.md'), 'keep file')

  const runtimeCalls: RuntimeCall[] = []
  const hostServices = createDiskWorkspaceServices(root, runtimeCalls)

  const created = await callHost(hostServices, 'workspaceFiles.createDir', {
    workspaceId: WORKSPACE_ID,
    relativePath: 'pages'
  })
  expect(created).toEqual({ ok: true, value: { ok: true } })
  expect((await stat(join(root, 'pages'))).isDirectory()).toBe(true)

  const nested = await callHost(hostServices, 'workspaceFiles.createDir', {
    workspaceId: WORKSPACE_ID,
    relativePath: 'parent/nested'
  })
  expect(nested).toEqual({ ok: true, value: { ok: true } })
  expect((await stat(join(root, 'parent', 'nested'))).isDirectory()).toBe(true)

  const overFile = await callHost(hostServices, 'workspaceFiles.createDir', {
    workspaceId: WORKSPACE_ID,
    relativePath: 'existing.md'
  })
  expect(overFile).toMatchObject({ ok: false, code: 'action_failed' })
  expect((await stat(join(root, 'existing.md'))).isFile()).toBe(true)
  expect(await readFile(join(root, 'existing.md'), 'utf8')).toBe('keep file')

  const overDirectory = await callHost(hostServices, 'workspaceFiles.createDir', {
    workspaceId: WORKSPACE_ID,
    relativePath: 'existing-dir'
  })
  expect(overDirectory).toMatchObject({ ok: false, code: 'action_failed' })
  expect((await stat(join(root, 'existing-dir'))).isDirectory()).toBe(true)
  expect(await readFile(join(root, 'existing-dir', 'keep.txt'), 'utf8')).toBe('keep dir')

  const createDirCalls = runtimeCalls
    .filter((call) => call.method === 'files.createDirNoClobber')
    .map((call) => call.params)
  expect(createDirCalls).toEqual([
    {
      worktree: WORKSPACE_SELECTOR,
      relativePath: 'pages',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    },
    {
      worktree: WORKSPACE_SELECTOR,
      relativePath: 'parent/nested',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    },
    {
      worktree: WORKSPACE_SELECTOR,
      relativePath: 'existing.md',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    },
    {
      worktree: WORKSPACE_SELECTOR,
      relativePath: 'existing-dir',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    }
  ])
})

it('renames workspace entries on disk through runtime mutations without overwriting existing files or directories', async () => {
  const root = await temporaryDiskWorkspace()
  await writeFile(join(root, 'notes.md'), 'hello rename')
  await writeFile(join(root, 'source.md'), 'source content')
  await writeFile(join(root, 'target.md'), 'original target')
  await mkdir(join(root, 'existing-dir'))
  await writeFile(join(root, 'existing-dir', 'keep.txt'), 'keep dir')

  const runtimeCalls: RuntimeCall[] = []
  const hostServices = createDiskWorkspaceServices(root, runtimeCalls)

  const renamed = await callHost(hostServices, 'workspaceFiles.rename', {
    workspaceId: WORKSPACE_ID,
    oldRelativePath: 'notes.md',
    newRelativePath: 'renamed.md'
  })
  expect(renamed).toEqual({ ok: true, value: { ok: true } })
  await expect(stat(join(root, 'notes.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(root, 'renamed.md'), 'utf8')).toBe('hello rename')

  const blockedByFile = await callHost(hostServices, 'workspaceFiles.rename', {
    workspaceId: WORKSPACE_ID,
    oldRelativePath: 'source.md',
    newRelativePath: 'target.md'
  })
  expect(blockedByFile).toMatchObject({ ok: false, code: 'action_failed' })
  expect(await readFile(join(root, 'source.md'), 'utf8')).toBe('source content')
  expect(await readFile(join(root, 'target.md'), 'utf8')).toBe('original target')

  const blockedByDirectory = await callHost(hostServices, 'workspaceFiles.rename', {
    workspaceId: WORKSPACE_ID,
    oldRelativePath: 'source.md',
    newRelativePath: 'existing-dir'
  })
  expect(blockedByDirectory).toMatchObject({ ok: false, code: 'action_failed' })
  expect(await readFile(join(root, 'source.md'), 'utf8')).toBe('source content')
  expect((await stat(join(root, 'existing-dir'))).isDirectory()).toBe(true)
  expect(await readFile(join(root, 'existing-dir', 'keep.txt'), 'utf8')).toBe('keep dir')

  const renameCalls = runtimeCalls
    .filter((call) => call.method === 'files.rename')
    .map((call) => call.params)
  expect(renameCalls).toEqual([
    {
      worktree: WORKSPACE_SELECTOR,
      oldRelativePath: 'notes.md',
      newRelativePath: 'renamed.md',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    },
    {
      worktree: WORKSPACE_SELECTOR,
      oldRelativePath: 'source.md',
      newRelativePath: 'target.md',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    },
    {
      worktree: WORKSPACE_SELECTOR,
      oldRelativePath: 'source.md',
      newRelativePath: 'existing-dir',
      expectedExecutionHostId: LOCAL_EXECUTION_HOST_ID
    }
  ])
})

it('deletes a non-empty folder recursively and leaves its neighbor untouched', async () => {
  const root = await temporaryDiskWorkspace()
  await mkdir(join(root, 'docs', 'nested'), { recursive: true })
  await writeFile(join(root, 'docs', 'a.md'), 'a')
  await writeFile(join(root, 'docs', 'nested', 'b.md'), 'b')
  await mkdir(join(root, 'neighbor'))
  await writeFile(join(root, 'neighbor', 'keep.md'), 'keep')

  const runtimeCalls: RuntimeCall[] = []
  const hostServices = createDiskWorkspaceServices(root, runtimeCalls)

  const result = await callHost(hostServices, 'workspaceFiles.delete', {
    workspaceId: WORKSPACE_ID,
    relativePath: 'docs',
    recursive: true
  })
  expect(result).toEqual({ ok: true, value: { ok: true } })
  await expect(stat(join(root, 'docs'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(root, 'neighbor', 'keep.md'), 'utf8')).toBe('keep')
  expect(runtimeCalls.map((call) => call.method)).toEqual(['worktree.show', 'files.delete'])
  const remove = runtimeCalls.find((call) => call.method === 'files.delete')
  expect(remove?.params).toMatchObject({
    worktree: WORKSPACE_SELECTOR,
    relativePath: 'docs',
    recursive: true
  })
})
