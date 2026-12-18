// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createFolderNestedGitSelector,
  folderNestedRepoPath,
  parseFolderNestedGitSelector,
  type FolderNestedRepoScanResult
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as FolderReposClient from '@/runtime/source-control/folder-repos/folder-repos-client'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import type { GitDiffResult } from '../../../../../shared/git/diff/git-diff-compare-types'
import type { DiffContent } from './editor-panel-content-types'
import { useEditorPanelDiffContentLoader } from './useEditorPanelDiffContentLoader'

const client = vi.hoisted(() => ({
  getFolderReposSettings: vi.fn(),
  scanFolderNestedRepos: vi.fn()
}))
const callRuntimeRpcMock = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', async (importOriginal) => ({
  ...(await importOriginal<typeof FolderReposClient>()),
  ...client
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCallModule>()),
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

const FOLDER_ID = 'f1'
const FOLDER_WORKTREE = `folder:${FOLDER_ID}`
const NESTED_RELATIVE = 'apps/web'
const initialAppState = useAppStore.getInitialState()
const initialScmState = useScmViewStore.getInitialState()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' }).trim()
}

function initRepo(dir: string, content: string): void {
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'src/app.ts'), content)
  git(dir, ['init', '-q'])
  git(dir, ['config', 'user.email', 'test@example.com'])
  git(dir, ['config', 'user.name', 'Test User'])
  git(dir, ['config', 'core.autocrlf', 'false'])
  git(dir, ['add', '--', 'src/app.ts'])
  git(dir, ['commit', '-q', '-m', 'initial'])
}

function gitShow(dir: string, spec: string): string {
  try {
    return execFileSync('git', ['show', spec], { cwd: dir, stdio: 'pipe', encoding: 'utf-8' })
  } catch {
    return ''
  }
}

describe('Changes mode resolves a folder file in its nested repository', () => {
  let folderPath: string

  beforeEach(() => {
    folderPath = mkdtempSync(join(tmpdir(), 'orca-editor-changes-nested-'))
    initRepo(folderPath, 'root-head\n')
    initRepo(join(folderPath, NESTED_RELATIVE), 'nested-head\n')
    writeFileSync(join(folderPath, 'src/app.ts'), 'root-working\n')
    writeFileSync(join(folderPath, NESTED_RELATIVE, 'src/app.ts'), 'nested-working\n')

    useAppStore.setState(initialAppState, true)
    useScmViewStore.setState(initialScmState, true)
    useAppStore.setState({
      folderWorkspaces: [folder(FOLDER_ID, 'g1', { folderPath, executionHostId: 'local' })],
      projectGroups: [group('g1', 'group', { executionHostId: 'local' })],
      repos: [],
      worktreesByRepo: {},
      activeWorktreeId: FOLDER_WORKTREE,
      activeWorkspaceExecutionHostId: 'local'
    })
    client.getFolderReposSettings.mockReset()
    client.scanFolderNestedRepos.mockReset()
    client.getFolderReposSettings.mockResolvedValue({
      fingerprint: 'fp-1',
      folderPath
    })
    const scan: FolderNestedRepoScanResult = {
      folderPath,
      repos: [
        { relativePath: '.', displayName: 'root', depth: 0, branch: 'main' },
        { relativePath: NESTED_RELATIVE, displayName: 'web', depth: 1, branch: 'main' }
      ],
      truncated: false,
      timedOut: false,
      stopped: false,
      durationMs: 1,
      maxDepth: 5,
      maxRepos: 100,
      settingsFingerprint: 'fp-1',
      settingsError: false,
      autorefresh: true,
      autofetch: false,
      autofetchPeriod: 180
    }
    client.scanFolderNestedRepos.mockResolvedValue(scan)
    callRuntimeRpcMock.mockReset()
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialAppState, true)
    useScmViewStore.setState(initialScmState, true)
    rmSync(folderPath, { recursive: true, force: true })
  })

  it('reads HEAD and working contents for same-named root and nested files from their own repositories', async () => {
    const targets: unknown[] = []
    const diffCalls: {
      worktree: string
      filePath: string
      staged: boolean
      compareAgainstHead: boolean
    }[] = []
    callRuntimeRpcMock.mockImplementation(
      async (target: unknown, method: string, params: unknown): Promise<GitDiffResult> => {
        expect(method).toBe('git.diff')
        if (!isRecord(params)) {
          throw new Error('Expected git.diff params')
        }
        const worktree = params.worktree
        const filePath = params.filePath
        const staged = params.staged
        const compareAgainstHead = params.compareAgainstHead
        if (
          typeof worktree !== 'string' ||
          typeof filePath !== 'string' ||
          typeof staged !== 'boolean' ||
          typeof compareAgainstHead !== 'boolean'
        ) {
          throw new Error('Expected complete git.diff params')
        }
        const selector = worktree.startsWith('id:') ? worktree.slice(3) : worktree
        const parsed = parseFolderNestedGitSelector(selector)
        if (!parsed) {
          throw new Error(`Expected a folder nested selector, got ${worktree}`)
        }
        const repoPath = folderNestedRepoPath(folderPath, parsed.relativePath)
        targets.push(target)
        diffCalls.push({ worktree, filePath, staged, compareAgainstHead })
        return {
          kind: 'text',
          originalContent: gitShow(repoPath, `HEAD:${filePath}`),
          modifiedContent: readFileSync(join(repoPath, filePath), 'utf-8'),
          originalIsBinary: false,
          modifiedIsBinary: false
        }
      }
    )
    const rootFile = makeOpenFile({
      id: 'root-changes',
      worktreeId: FOLDER_WORKTREE,
      filePath: `${folderPath}/src/app.ts`,
      relativePath: 'src/app.ts',
      language: 'typescript',
      mode: 'edit'
    })
    const nestedFile = makeOpenFile({
      id: 'nested-changes',
      worktreeId: FOLDER_WORKTREE,
      filePath: `${folderPath}/${NESTED_RELATIVE}/src/app.ts`,
      relativePath: `${NESTED_RELATIVE}/src/app.ts`,
      language: 'typescript',
      mode: 'edit'
    })
    let contents: Record<string, DiffContent> = {}
    const { result } = renderHook(() =>
      useEditorPanelDiffContentLoader({
        diffReadGenerationCounterRef: { current: 0 },
        diffReadGenerationRef: { current: {} },
        outstandingDiffReadsRef: { current: {} },
        setDiffContents: (update) => {
          contents = typeof update === 'function' ? update(contents) : update
        }
      })
    )

    await act(async () => {
      await result.current(rootFile)
    })
    await act(async () => {
      await result.current(nestedFile)
    })

    expect(contents['root-changes']).toMatchObject({
      originalContent: 'root-head\n',
      modifiedContent: 'root-working\n'
    })
    expect(contents['nested-changes']).toMatchObject({
      originalContent: 'nested-head\n',
      modifiedContent: 'nested-working\n'
    })
    expect(targets).toEqual([{ kind: 'local' }, { kind: 'local' }])
    expect(diffCalls).toEqual([
      {
        worktree: `id:${createFolderNestedGitSelector(FOLDER_WORKTREE, '.')}`,
        filePath: 'src/app.ts',
        staged: false,
        compareAgainstHead: true
      },
      {
        worktree: `id:${createFolderNestedGitSelector(FOLDER_WORKTREE, NESTED_RELATIVE)}`,
        filePath: 'src/app.ts',
        staged: false,
        compareAgainstHead: true
      }
    ])
  })
})
