// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { GitHistoryResult } from '../../../shared/git/history/git-history-types'
import { toRuntimeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { ScmViewId } from '@/components/right-sidebar/source-control/scm/views/scm-view-registry'
import { ScmViewsIconStrip } from '@/components/right-sidebar/source-control/scm/views/scm-views-icon-strip'
import { CommitsView } from '@/components/right-sidebar/source-control/scm/views/commits/commits-view'
import { CommitsIncomingNode } from '@/components/right-sidebar/source-control/scm/views/commits/commits-incoming-node'
import { BranchesView } from '@/components/right-sidebar/source-control/scm/views/branches/branches-view'
import { RemotesView } from '@/components/right-sidebar/source-control/scm/views/remotes/remotes-view'
import { StashesView } from '@/components/right-sidebar/source-control/scm/views/stashes/stashes-view'
import { TagsView } from '@/components/right-sidebar/source-control/scm/views/tags/tags-view'
import { ContributorsView } from '@/components/right-sidebar/source-control/scm/views/contributors/contributors-view'
import { ContributorsTitleActions } from '@/components/right-sidebar/source-control/scm/views/contributors/contributors-title-actions'
import { WorktreesView } from '@/components/right-sidebar/source-control/scm/views/worktrees/worktrees-view'
import { FileHistoryView } from '@/components/right-sidebar/source-control/scm/views/file-history/file-history-view'
import { FileHistoryTitleActions } from '@/components/right-sidebar/source-control/scm/views/file-history/file-history-title-actions'
import { TagsTitleActions } from '@/components/right-sidebar/source-control/scm/views/tags/tags-title-actions'
import { StashesTitleActions } from '@/components/right-sidebar/source-control/scm/views/stashes/stashes-title-actions'

const mocks = vi.hoisted(() => {
  const noop = (): void => {}
  const emptyResult = (): GitHistoryResult => ({
    items: [],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50
  })
  type Upstream = {
    name: string
    ahead: number
    behind: number
    remote?: string
    gone?: boolean
  }
  const repoRead: {
    data: unknown
    error: string | null
    loading: boolean
    loadedAt: number
  } = { data: [], error: null, loading: false, loadedAt: 0 }
  const commitsHistory: {
    result: GitHistoryResult | null
    error: string | null
    loading: boolean
    loadingMore: boolean
    loadedAt: number
    loadMore: () => void
  } = {
    result: emptyResult(),
    error: null,
    loading: false,
    loadingMore: false,
    loadedAt: 0,
    loadMore: noop
  }
  const branchesState: {
    status: 'ready' | 'error'
    data: { local: unknown[]; remote: unknown[]; currentId: string | null }
    error?: string
  } = {
    status: 'ready',
    data: { local: [], remote: [], currentId: null }
  }
  const branches = {
    state: branchesState,
    data: branchesState.data,
    context: null,
    expanded: new Set<string>(),
    commits: {},
    toggleBranch: noop,
    toggleExpanded: noop,
    checkoutBranchId: null,
    comparingRefs: false,
    checkout: vi.fn(async () => true),
    compare: vi.fn(),
    compareRefs: vi.fn(async () => undefined),
    loadMore: noop,
    loadCommits: noop,
    refresh: noop
  }
  const inlineContext: {
    current: string | null
    head: null
    upstreamSettled: boolean
    upstream: Upstream | undefined
    remotes: unknown[]
    remotesPending: boolean
    hosted: boolean
    compareWorkingBlocked: null
    branchCompareBlocked: null
    pushToBlocked: null
    branchCompare: boolean
    fastForward: boolean
    pushTo: boolean
    compareWorking: boolean
    compareHead: () => Promise<void>
    compareWorktree: () => Promise<void>
  } = {
    current: 'main',
    head: null,
    upstreamSettled: true,
    upstream: undefined,
    remotes: [],
    remotesPending: false,
    hosted: false,
    compareWorkingBlocked: null,
    branchCompareBlocked: null,
    pushToBlocked: null,
    branchCompare: true,
    fastForward: true,
    pushTo: true,
    compareWorking: true,
    compareHead: async () => {},
    compareWorktree: async () => {}
  }
  const tagActions: {
    busy: boolean
    blocked: string | null
    switchBlocked: (tag: unknown) => string | null
    switchTo: (tag: unknown) => void
    push: (tag: unknown) => void
    pushDialog: null
    pendingDelete: null
    requestDelete: (tag: unknown) => void
    cancelDelete: () => void
    remove: (tag: unknown) => void
    removeRemote: (tag: unknown) => void
    create: (name: string, message: string) => Promise<boolean>
  } = {
    busy: false,
    blocked: null,
    switchBlocked: vi.fn(() => null),
    switchTo: noop,
    push: noop,
    pushDialog: null,
    pendingDelete: null,
    requestDelete: noop,
    cancelDelete: noop,
    remove: noop,
    removeRemote: noop,
    create: vi.fn(async () => false)
  }
  const stashActions: {
    busy: boolean
    blocked: string | null
    dialog: null
    pendingDrop: null
    cancelDrop: () => void
    drop: () => void
    create: (message: string, includeUntracked: boolean) => Promise<boolean>
    createStaged: (message: string) => Promise<boolean>
    dropAll: () => void
  } = {
    busy: false,
    blocked: null,
    dialog: null,
    pendingDrop: null,
    cancelDrop: noop,
    drop: noop,
    create: vi.fn(async () => false),
    createStaged: vi.fn(async () => false),
    dropAll: noop
  }
  return {
    capability: vi.fn((_capability: unknown) => true),
    repoRead,
    commitsHistory,
    branches,
    inlineContext,
    tagActions,
    stashActions
  }
})

const noop = (): void => {}
const DECLINE_CONFIRMATION = async (): Promise<boolean> => false

vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: (_target: unknown, capability: unknown) =>
    mocks.capability(capability)
}))
vi.mock('@/components/right-sidebar/source-control/scm/views/use-scm-view-branches', () => ({
  useScmViewBranches: () => mocks.branches
}))
vi.mock('@/components/right-sidebar/source-control/scm/views/use-scm-view-repo-read', () => ({
  useScmViewRepoRead: () => mocks.repoRead
}))
vi.mock('@/components/right-sidebar/source-control/scm/views/commits/use-commits-history', () => ({
  useCommitsHistory: () => mocks.commitsHistory
}))
vi.mock(
  '@/components/right-sidebar/source-control/scm/views/commits/use-scm-unpushed-commits',
  () => ({
    useScmUnpushedCommits: () => new Set()
  })
)
vi.mock('@/components/right-sidebar/source-control/scm/views/use-scm-view-row-opening', () => ({
  useScmViewRowOpening: () => ({
    resolveSplitTargetGroupId: () => null,
    handleOpenDiff: noop,
    openEntry: noop
  })
}))
vi.mock('@/components/right-sidebar/source-control/sync/use-git-history-commit-actions', () => ({
  useGitHistoryCommitActions: () => ({
    loadCommitFiles: async () => [],
    openCommitFile: noop
  })
}))
vi.mock('@/components/right-sidebar/source-control/sync/use-git-history-commit-files', () => ({
  useGitHistoryCommitFiles: () => ({
    expanded: new Set<string>(),
    filesByCommit: {},
    handleToggleExpand: noop
  })
}))
vi.mock('@/components/right-sidebar/source-control/scm/views/scm-inline-action-context', () => ({
  ScmInlineActionProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  ScmInlineActionReads: ({ children }: { children: ReactNode }) => <>{children}</>,
  useScmInlineRemotes: () => ({ data: [], error: null, loading: false, loadedAt: 0 }),
  useScmInlineActionContext: () => mocks.inlineContext
}))
vi.mock(
  '@/components/right-sidebar/source-control/scm/views/branches/use-branch-write-actions',
  () => ({
    useBranchWriteActions: () => ({
      merge: noop,
      rebase: noop,
      push: noop,
      fetchBranch: noop,
      rename: noop,
      remove: noop,
      removeRemote: noop,
      busy: false,
      dialog: null
    })
  })
)
vi.mock(
  '@/components/right-sidebar/source-control/scm/views/branches/use-compare-blocked-reason',
  () => ({
    useCompareBlockedReason: () => null
  })
)
vi.mock('@/components/right-sidebar/source-control/scm/repos/scm-write-gate', () => ({
  ScmWriteGateProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useScmWriteGate: () => ({ writable: true, reason: null })
}))
vi.mock('@/components/right-sidebar/source-control/scm/views/tags/use-tag-actions', () => ({
  useTagActions: () => mocks.tagActions
}))
vi.mock('@/components/right-sidebar/source-control/scm/views/stashes/use-stash-actions', () => ({
  useStashActions: () => mocks.stashActions
}))

function makeRepo(overrides: Partial<ScmRepo> = {}): ScmRepo {
  return {
    key: 'local::repo-1',
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    worktreeId: 'repo-1',
    worktreePath: '/repo',
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: 'Repo',
    pathLabel: '/repo',
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main',
    ...overrides
  }
}

function emptyHistory(overrides: Partial<GitHistoryResult> = {}): GitHistoryResult {
  return {
    items: [],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50,
    ...overrides
  }
}

function renderWithI18n(ui: ReactNode) {
  return render(
    <TranslationScopeProvider>
      <TooltipProvider>
        <ConfirmationDialogContext.Provider value={DECLINE_CONFIRMATION}>
          {ui}
        </ConfirmationDialogContext.Provider>
      </TooltipProvider>
    </TranslationScopeProvider>
  )
}

async function setLanguage(language: 'en' | 'zh'): Promise<void> {
  await act(async () => {
    await setRendererUiLanguage(language)
  })
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  useAppStore.setState(useAppStore.getInitialState(), true)
  mocks.capability.mockReset()
  mocks.capability.mockReturnValue(true)
  mocks.repoRead.data = []
  mocks.repoRead.error = null
  mocks.commitsHistory.result = emptyHistory()
  mocks.commitsHistory.error = null
  mocks.commitsHistory.loading = false
  mocks.commitsHistory.loadedAt = 0
  mocks.branches.state = {
    status: 'ready',
    data: { local: [], remote: [], currentId: null }
  }
  mocks.branches.data = { local: [], remote: [], currentId: null }
  mocks.inlineContext.current = 'main'
  mocks.inlineContext.upstream = undefined
  mocks.tagActions.blocked = null
  mocks.stashActions.blocked = null
})

afterEach(async () => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.clearAllMocks()
  document.body.innerHTML = ''
  await setLanguage('en')
  expect(i18n.language).toBe('en')
})

describe('repository views titles, empty states and actions', () => {
  it('switches every views-strip title between English and Chinese', async () => {
    function Strip() {
      return (
        <ScmViewsIconStrip
          current={'commits' satisfies ScmViewId}
          defaultViewId="commits"
          unsupported={new Map()}
          onSelect={noop}
          onSetAsDefault={noop}
        />
      )
    }
    renderWithI18n(<Strip />)
    expect(screen.getByRole('button', { name: 'Commits' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Worktrees' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Branches' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remotes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stashes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tags' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Contributors' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'File History' })).toBeTruthy()

    await setLanguage('zh')
    expect(screen.getByRole('button', { name: '提交' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '工作树' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '分支' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '远程' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '储藏' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '标签' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '贡献者' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '文件历史' })).toBeTruthy()

    await setLanguage('en')
    expect(screen.getByRole('button', { name: 'Tags' })).toBeTruthy()
  })

  it('switches Commits, Branches, Remotes and Worktrees empty states between English and Chinese', async () => {
    const repo = makeRepo()
    // Commits empty
    renderWithI18n(<CommitsView repo={repo} refreshRevision={0} depth={0} />)
    expect(await screen.findByText('No commits yet')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('暂无提交')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // Branches empty
    renderWithI18n(<BranchesView repo={repo} refreshRevision={0} depth={0} />)
    expect(screen.getByText('No branches')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有分支')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // Remotes empty
    renderWithI18n(<RemotesView repo={repo} refreshRevision={0} depth={0} />)
    expect(screen.getByText('No remotes')).toBeTruthy()
    expect(screen.getByText('Add Remote…')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有远程')).toBeTruthy()
    expect(screen.getByText('添加远程…')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // Worktrees empty
    renderWithI18n(<WorktreesView repo={repo} refreshRevision={0} depth={0} />)
    expect(screen.getByText('No worktrees')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有工作树')).toBeTruthy()
  })

  it('switches Stashes, Tags, Contributors and File History empty states between English and Chinese', async () => {
    const repo = makeRepo()
    renderWithI18n(<StashesView repo={repo} refreshRevision={0} depth={0} />)
    expect(screen.getByText('No stashes')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有储藏')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    renderWithI18n(<TagsView repo={repo} refreshRevision={0} depth={0} />)
    expect(screen.getByText('No tags')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有标签')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    renderWithI18n(<ContributorsView repo={repo} refreshRevision={0} depth={0} />)
    expect(screen.getByText('No contributors')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有贡献者')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    const openFile: OpenFile = {
      id: 'file-1',
      filePath: '/repo/src/app.ts',
      relativePath: 'src/app.ts',
      worktreeId: repo.worktreeId,
      language: 'typescript',
      isDirty: false,
      mode: 'edit'
    }
    useAppStore.setState({
      openFiles: [openFile],
      activeFileId: openFile.id,
      gitStatusByWorktree: { [repo.worktreeId]: [] }
    })
    renderWithI18n(<FileHistoryView repos={[repo]} refreshRevision={0} />)
    expect(await screen.findByText('No commits found for this file')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByText('没有找到此文件的提交')).toBeTruthy()
  })

  it('switches incoming plural counts, remote names and host upgrade guidance between English and Chinese', async () => {
    const repo = makeRepo()
    const result = emptyHistory({
      currentRef: { id: 'refs/heads/main', name: 'main', category: 'branches', revision: 'head-1' },
      remoteRef: {
        id: 'refs/remotes/origin/main',
        name: 'origin/main',
        category: 'remote branches',
        revision: 'remote-1'
      }
    })
    mocks.inlineContext.current = 'main'
    mocks.inlineContext.upstream = {
      name: 'origin/main',
      remote: 'origin',
      ahead: 0,
      behind: 1
    }
    const actions = {
      loadCommitFiles: async () => [],
      openHistoryCommitDiff: async () => {},
      openCommitFile: noop,
      handleCommitAction: noop
    }
    const view = renderWithI18n(
      <CommitsIncomingNode
        repo={repo}
        result={result}
        historySettled
        depth={0}
        refreshRevision={0}
        actions={actions}
      />
    )
    expect(screen.getByText('Incoming')).toBeTruthy()
    expect(screen.getByText('1 commit to pull from origin')).toBeTruthy()

    mocks.inlineContext.upstream = { ...mocks.inlineContext.upstream, behind: 2 }
    view.rerender(
      <TranslationScopeProvider>
        <TooltipProvider>
          <ConfirmationDialogContext.Provider value={DECLINE_CONFIRMATION}>
            <CommitsIncomingNode
              repo={repo}
              result={result}
              historySettled
              depth={0}
              refreshRevision={0}
              actions={actions}
            />
          </ConfirmationDialogContext.Provider>
        </TooltipProvider>
      </TranslationScopeProvider>
    )
    expect(screen.getByText('2 commits to pull from origin')).toBeTruthy()

    await setLanguage('zh')
    expect(screen.getByText('传入')).toBeTruthy()
    expect(screen.getByText('可从 origin 拉取 2 个提交')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // Older host: count plus explicit upgrade hint with host variable instead of an expandable range.
    mocks.capability.mockReturnValue(false)
    const envRepo = makeRepo({
      key: 'env-1::repo-1',
      executionHostId: toRuntimeExecutionHostId('env-1'),
      target: { kind: 'environment', environmentId: 'env-1' },
      hostLabel: 'BuildHost'
    })
    mocks.inlineContext.upstream = { name: 'origin/main', remote: 'origin', ahead: 0, behind: 1 }
    renderWithI18n(
      <CommitsIncomingNode
        repo={envRepo}
        result={result}
        historySettled
        depth={0}
        refreshRevision={0}
        actions={actions}
      />
    )
    expect(
      screen.getByText(/1 commit to pull from origin.*Update Orca on env-1 to list them/)
    ).toBeTruthy()
    await setLanguage('zh')
    expect(
      screen.getByText(/可从 origin 拉取 1 个提交.*更新 env-1 上的 Orca 后可列出这些提交/)
    ).toBeTruthy()
  })

  it('switches contributor, stash, tag and File History title actions between English and Chinese', async () => {
    const repo = makeRepo()
    // Contributors scope label with variable
    renderWithI18n(<ContributorsTitleActions />)
    expect(screen.getByRole('button', { name: 'Contributors: Current Branch' })).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByRole('button', { name: '贡献者：当前分支' })).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // Tags create action and popover variable copy
    renderWithI18n(<TagsTitleActions activeRepo={repo} repos={[repo]} />)
    expect(screen.getByRole('button', { name: 'Create Tag' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Create Tag' }))
    expect(await screen.findByText('Tag HEAD in Repo')).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getAllByRole('button', { name: '创建标签' }).length).toBeGreaterThan(0)
    expect(await screen.findByText('在 Repo 的 HEAD 上创建标签')).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // Stashes actions
    renderWithI18n(<StashesTitleActions activeRepo={repo} repos={[repo]} />)
    expect(screen.getByRole('button', { name: 'Stash Changes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'More Stash Actions' })).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByRole('button', { name: '储藏更改' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '更多储藏操作' })).toBeTruthy()
    await setLanguage('en')
    cleanup()

    // File History pin/follow actions
    const openFile: OpenFile = {
      id: 'file-1',
      filePath: '/repo/src/app.ts',
      relativePath: 'src/app.ts',
      worktreeId: repo.worktreeId,
      language: 'typescript',
      isDirty: false,
      mode: 'edit'
    }
    useAppStore.setState({ openFiles: [openFile], activeFileId: openFile.id })
    renderWithI18n(<FileHistoryTitleActions activeRepo={repo} repos={[repo]} />)
    expect(screen.getByRole('button', { name: 'Pin to This File' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Follow Renames' })).toBeTruthy()
    await setLanguage('zh')
    expect(screen.getByRole('button', { name: '固定到此文件' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '跟踪重命名' })).toBeTruthy()
  })
})
