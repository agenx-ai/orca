// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { stageFileContent } from '../../../../../main/git/source-control/mutations/stage-content'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  gitIndexEntry,
  notifyEditorGitIndexChange
} from '../diff/hunk-staging/git-index-change-event'
import { useEditorPanelGitIndexChangeReload } from './useEditorPanelGitIndexChangeReload'
import type { EditorPanelDiffContentLoader } from './useEditorPanelDiffContentLoader'

const WORKTREE_ID = 'repo-1::/repo'
const REMOTE_HOST = 'runtime:env-1'
const REMOTE_WORKTREE_ID = 'repo-remote::/repo'
const initialAppState = useAppStore.getInitialState()

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' }).trim()
}

function localDiff(repoPath: string, id: string, relativePath = 'src/a.ts'): OpenFile {
  return makeOpenFile({
    id,
    worktreeId: WORKTREE_ID,
    filePath: `${repoPath}/${relativePath}`,
    relativePath,
    mode: 'diff',
    diffSource: 'unstaged'
  })
}

function remoteDiff(id: string): OpenFile {
  return makeOpenFile({
    id,
    worktreeId: REMOTE_WORKTREE_ID,
    filePath: '/repo/src/a.ts',
    relativePath: 'src/a.ts',
    mode: 'diff',
    diffSource: 'unstaged',
    operationProvenance: {
      generation: {
        route: { executionHostId: REMOTE_HOST, runtimeEnvironmentId: 'env-1' },
        runtimeConnectionGeneration: null,
        runtimePairingRevision: undefined,
        runtimeSshGeneration: null,
        nestedSshGeneration: null,
        directSshGeneration: null
      },
      ownershipProjection: 'explicit' as const
    }
  })
}

function seedRoutes(repoPath: string): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [
      {
        id: 'repo-1',
        path: repoPath,
        displayName: 'Repo',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: 'local'
      },
      {
        id: 'repo-remote',
        path: '/repo',
        displayName: 'Remote',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: REMOTE_HOST
      }
    ],
    worktreesByRepo: {
      'repo-1': [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: 'repo-1',
          path: repoPath,
          hostId: 'local'
        })
      ],
      'repo-remote': [
        makeWorktree({
          id: REMOTE_WORKTREE_ID,
          repoId: 'repo-remote',
          path: '/repo',
          hostId: REMOTE_HOST
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local'
  })
}

function useReloadHarness(args: {
  openFiles: OpenFile[]
  activeFileId: string | null
  isVisible?: boolean
}) {
  const openFilesRef = useRef(args.openFiles)
  const activeContentFileIdRef = useRef(args.activeFileId)
  const isVisibleRef = useRef(args.isVisible ?? true)
  const loadDiffContent = vi.fn<EditorPanelDiffContentLoader>(async () => {})
  const invalidateDiffContent = vi.fn()
  useEditorPanelGitIndexChangeReload({
    activeContentFileIdRef,
    isVisibleRef,
    openFilesRef,
    invalidateDiffContent,
    loadDiffContent
  })
  return { loadDiffContent, invalidateDiffContent, activeContentFileIdRef }
}

describe('single-file diff index-change reload', () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-editor-index-reload-'))
    git(repo, ['init', '-q'])
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test User'])
    git(repo, ['config', 'core.autocrlf', 'false'])
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'src/a.ts'), 'base\n')
    git(repo, ['add', '--', 'src/a.ts'])
    git(repo, ['commit', '-q', '-m', 'initial'])
    seedRoutes(repo)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialAppState, true)
    rmSync(repo, { recursive: true, force: true })
  })

  it('reloads the active visible diff after a real partial stage and ignores same-path tabs on another host or path', async () => {
    writeFileSync(join(repo, 'src/a.ts'), 'base\nstage me\nkeep me\n')
    await stageFileContent(repo, 'src/a.ts', 'base\nstage me\n')

    const active = localDiff(repo, 'active', 'src/a.ts')
    const hidden = localDiff(repo, 'hidden', 'src/a.ts')
    const otherPath = localDiff(repo, 'other-path', 'src/other.ts')
    const remote = remoteDiff('remote')
    const { result } = renderHook(() =>
      useReloadHarness({
        openFiles: [active, hidden, otherPath, remote],
        activeFileId: active.id,
        isVisible: true
      })
    )

    act(() => {
      notifyEditorGitIndexChange(
        gitIndexEntry(
          { target: { kind: 'local' }, worktreeId: WORKTREE_ID, worktreePath: repo },
          'src/a.ts'
        )
      )
    })

    expect(result.current.loadDiffContent).toHaveBeenCalledTimes(1)
    expect(result.current.loadDiffContent).toHaveBeenCalledWith(active, { force: true })
    expect(result.current.invalidateDiffContent).toHaveBeenCalledTimes(1)
    expect(result.current.invalidateDiffContent).toHaveBeenCalledWith([hidden.id])

    result.current.loadDiffContent.mockClear()
    result.current.invalidateDiffContent.mockClear()
    result.current.activeContentFileIdRef.current = remote.id
    act(() => {
      notifyEditorGitIndexChange({
        executionHostId: REMOTE_HOST,
        worktreePath: '/repo',
        relativePath: 'src/a.ts'
      })
    })
    expect(result.current.loadDiffContent).toHaveBeenCalledTimes(1)
    expect(result.current.loadDiffContent).toHaveBeenCalledWith(remote, { force: true })
    expect(result.current.invalidateDiffContent).not.toHaveBeenCalled()

    result.current.loadDiffContent.mockClear()
    result.current.activeContentFileIdRef.current = otherPath.id
    act(() => {
      notifyEditorGitIndexChange(
        gitIndexEntry(
          {
            target: { kind: 'local' },
            worktreeId: WORKTREE_ID,
            worktreePath: repo
          },
          'src/other.ts'
        )
      )
    })
    expect(result.current.loadDiffContent).toHaveBeenCalledTimes(1)
    expect(result.current.loadDiffContent).toHaveBeenCalledWith(otherPath, { force: true })
  })

  it('invalidates an inactive visible diff instead of loading it', () => {
    const inactive = localDiff(repo, 'inactive')
    const { result } = renderHook(() =>
      useReloadHarness({
        openFiles: [inactive],
        activeFileId: 'some-other-file',
        isVisible: true
      })
    )

    act(() => {
      notifyEditorGitIndexChange(
        gitIndexEntry(
          { target: { kind: 'local' }, worktreeId: WORKTREE_ID, worktreePath: repo },
          'src/a.ts'
        )
      )
    })

    expect(result.current.loadDiffContent).not.toHaveBeenCalled()
    expect(result.current.invalidateDiffContent).toHaveBeenCalledWith([inactive.id])
  })
})
