// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeRpcCall from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as ScmRepoStatusRead from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { EditorGitEntryButtons } from './EditorGitEntryButtons'
import { EditorDiffGitActions } from './EditorHeaderGitActions'
import { findDiffSectionStatusEntry } from './editor-git-entry-route'
import { useDiffTabGitActions } from './use-editor-git-entry-actions'

const mocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn(),
  readScmRepoStatus: vi.fn(),
  stage: vi.fn(),
  unstage: vi.fn(),
  discard: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCall>()),
  callRuntimeRpc: mocks.callRuntimeRpc
}))
vi.mock(
  '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read',
  async (importOriginal) => ({
    ...(await importOriginal<typeof ScmRepoStatusRead>()),
    readScmRepoStatus: mocks.readScmRepoStatus
  })
)

const LOCAL_PATH = '/work/local'
const REMOTE_PATH = '/remote/repo'
const LOCAL_WORKTREE = 'wt-local'
const REMOTE_WORKTREE = 'wt-remote'
const REMOTE_HOST = 'runtime:env-1'
const initialAppState = useAppStore.getInitialState()
const initialScmState = useScmViewStore.getInitialState()

function scmRepo(args: {
  worktreeId: string
  worktreePath: string
  executionHostId: ScmRepo['executionHostId']
  target: ScmRepo['target']
  name: string
}): ScmRepo {
  return {
    key: `${args.executionHostId}::${args.worktreeId}`,
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    worktreeId: args.worktreeId,
    worktreePath: args.worktreePath,
    executionHostId: args.executionHostId,
    connectionId: null,
    target: args.target,
    name: args.name,
    pathLabel: args.worktreePath,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main'
  }
}

const unstagedEntry: GitStatusEntry = {
  path: 'src/a.ts',
  status: 'modified',
  area: 'unstaged'
}
const stagedEntry: GitStatusEntry = {
  path: 'src/a.ts',
  status: 'modified',
  area: 'staged'
}
const untrackedEntry: GitStatusEntry = {
  path: 'src/new.ts',
  status: 'untracked',
  area: 'untracked'
}

function localFile(diffSource: 'staged' | 'unstaged', relativePath = 'src/a.ts'): OpenFile {
  return makeOpenFile({
    id: `local-${diffSource}-${relativePath}`,
    filePath: `${LOCAL_PATH}/${relativePath}`,
    relativePath,
    worktreeId: LOCAL_WORKTREE,
    mode: 'diff',
    diffSource
  })
}

function remoteFile(diffSource: 'staged' | 'unstaged', relativePath = 'src/a.ts'): OpenFile {
  return makeOpenFile({
    id: `remote-${diffSource}-${relativePath}`,
    filePath: `${REMOTE_PATH}/${relativePath}`,
    relativePath,
    worktreeId: REMOTE_WORKTREE,
    mode: 'diff',
    diffSource,
    runtimeEnvironmentId: 'env-1',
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

function seedStores(
  statuses: GitStatusEntry[] = [unstagedEntry, stagedEntry, untrackedEntry]
): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [
      {
        id: 'repo-local',
        path: LOCAL_PATH,
        displayName: 'Local',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: 'local'
      },
      {
        id: 'repo-remote',
        path: REMOTE_PATH,
        displayName: 'Remote',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: REMOTE_HOST
      }
    ],
    worktreesByRepo: {
      'repo-local': [
        makeWorktree({
          id: LOCAL_WORKTREE,
          repoId: 'repo-local',
          path: LOCAL_PATH,
          hostId: 'local'
        })
      ],
      'repo-remote': [
        makeWorktree({
          id: REMOTE_WORKTREE,
          repoId: 'repo-remote',
          path: REMOTE_PATH,
          hostId: REMOTE_HOST
        })
      ]
    },
    activeWorktreeId: LOCAL_WORKTREE,
    activeWorkspaceExecutionHostId: 'local',
    gitStatusByWorktree: {
      [LOCAL_WORKTREE]: statuses,
      [REMOTE_WORKTREE]: [unstagedEntry, stagedEntry]
    }
  })
  useScmViewStore.setState(initialScmState, true)
  useScmViewStore.setState({
    repos: [
      scmRepo({
        worktreeId: LOCAL_WORKTREE,
        worktreePath: LOCAL_PATH,
        executionHostId: 'local',
        target: { kind: 'local' },
        name: 'Local'
      }),
      scmRepo({
        worktreeId: REMOTE_WORKTREE,
        worktreePath: REMOTE_PATH,
        executionHostId: REMOTE_HOST,
        target: { kind: 'environment', environmentId: 'env-1' },
        name: 'Remote'
      })
    ]
  })
}

function SectionGitAction({
  file,
  section
}: {
  file: OpenFile
  section: { path: string; area?: GitStatusEntry['area'] }
}): React.JSX.Element | null {
  const git = useDiffTabGitActions(file, true)
  const entry = findDiffSectionStatusEntry(git.entries, section)
  return entry ? (
    <EditorGitEntryButtons entry={entry} actions={git.actions} variant="section" />
  ) : null
}

function buttonLabels(): string[] {
  return screen
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '')
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset()
  }
  mocks.readScmRepoStatus.mockResolvedValue(undefined)
  mocks.callRuntimeRpc.mockResolvedValue(undefined)
  mocks.stage.mockResolvedValue(undefined)
  mocks.unstage.mockResolvedValue(undefined)
  mocks.discard.mockResolvedValue(undefined)
  vi.stubGlobal('api', {
    git: {
      stage: mocks.stage,
      unstage: mocks.unstage,
      discard: mocks.discard
    }
  })
  seedStores()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(initialAppState, true)
  useScmViewStore.setState(initialScmState, true)
})

describe('diff action source matrix and tab-host routing', () => {
  it('shows Stage, Unstage, and Discard actions in single-file diff headers according to the status area', () => {
    const rendered = render(<EditorDiffGitActions file={localFile('unstaged')} />)
    expect(buttonLabels()).toEqual(['Discard changes', 'Stage'])
    rendered.unmount()

    render(<EditorDiffGitActions file={localFile('staged')} />)
    expect(buttonLabels()).toEqual(['Unstage'])
    cleanup()

    render(<EditorDiffGitActions file={localFile('unstaged', 'src/new.ts')} />)
    expect(buttonLabels()).toEqual(['Delete untracked file', 'Stage'])
  })

  it('shows the same source matrix in multi-file diff section headers', () => {
    const rendered = render(
      <SectionGitAction
        file={localFile('unstaged')}
        section={{ path: 'src/a.ts', area: 'unstaged' }}
      />
    )
    expect(buttonLabels()).toEqual(['Discard changes', 'Stage'])
    rendered.unmount()

    render(
      <SectionGitAction file={localFile('staged')} section={{ path: 'src/a.ts', area: 'staged' }} />
    )
    expect(buttonLabels()).toEqual(['Unstage'])
    cleanup()

    render(
      <SectionGitAction
        file={localFile('unstaged', 'src/new.ts')}
        section={{ path: 'src/new.ts', area: 'untracked' }}
      />
    )
    expect(buttonLabels()).toEqual(['Delete untracked file', 'Stage'])
  })

  it('routes actions to the tab host and repository even after the active workspace host switches', async () => {
    render(<EditorDiffGitActions file={remoteFile('staged')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Unstage' }))
    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'env-1' },
        'git.unstage',
        { worktree: `id:${REMOTE_WORKTREE}`, filePath: 'src/a.ts' },
        { timeoutMs: 15_000 }
      )
    })
    expect(mocks.unstage).not.toHaveBeenCalled()
    cleanup()

    act(() => {
      useAppStore.setState({
        activeWorktreeId: REMOTE_WORKTREE,
        activeWorkspaceExecutionHostId: REMOTE_HOST
      })
    })
    mocks.callRuntimeRpc.mockClear()
    mocks.stage.mockClear()
    render(<EditorDiffGitActions file={localFile('unstaged')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stage' }))
    await waitFor(() => {
      expect(mocks.stage).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreePath: LOCAL_PATH,
          filePath: 'src/a.ts'
        })
      )
    })
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()
    cleanup()

    mocks.stage.mockClear()
    mocks.callRuntimeRpc.mockClear()
    render(<EditorDiffGitActions file={remoteFile('unstaged')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Stage' }))
    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'env-1' },
        'git.stage',
        { worktree: `id:${REMOTE_WORKTREE}`, filePath: 'src/a.ts' },
        { timeoutMs: 15_000 }
      )
    })
    expect(mocks.stage).not.toHaveBeenCalled()
  })

  it('routes discard through the confirmation dialog to the tab host', async () => {
    render(<EditorDiffGitActions file={localFile('unstaged')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => {
      expect(mocks.discard).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreePath: LOCAL_PATH,
          filePath: 'src/a.ts'
        })
      )
    })
    cleanup()

    mocks.callRuntimeRpc.mockClear()
    render(<EditorDiffGitActions file={remoteFile('unstaged')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'environment', environmentId: 'env-1' },
        'git.discard',
        { worktree: `id:${REMOTE_WORKTREE}`, filePath: 'src/a.ts' },
        { timeoutMs: 15_000 }
      )
    })
    expect(mocks.discard).toHaveBeenCalledTimes(1)
  })
})
