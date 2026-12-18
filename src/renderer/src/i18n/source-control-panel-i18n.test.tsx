// @vitest-environment happy-dom
import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useAppStore } from '@/store/index'
import type { GitHistoryResult } from '../../../shared/git/history/git-history-types'
import type { GitHistoryPanelState } from '@/components/right-sidebar/source-control/sync/git-history-page-store'
import type { MultiRepoWorkspaceStatusSnapshot } from '../../../shared/project/source-control/multi-repo-source-control-types'
import { toRuntimeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { TaskFolderSourceControlRoute } from '@/runtime/source-control/git/runtime-task-folder-client'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type * as ScmViewStoreModule from '@/lib/source-control/scm-view/scm-view-store'
import type * as TaskFolderClientModule from '@/runtime/source-control/git/runtime-task-folder-client'
import type {
  ScmFolderScanState,
  ScmRepositoriesModel
} from '@/components/right-sidebar/source-control/scm/repos/use-scm-repositories'
import { useRepositoriesPaneSpec } from '@/components/right-sidebar/source-control/scm/repositories/repositories-pane-spec'
import { RepositoryRow } from '@/components/right-sidebar/source-control/scm/repositories/repository-row'
import { ScmPaneHeader } from '@/components/right-sidebar/source-control/scm/panes/scm-pane-header'
import { useScmChangesPane } from '@/components/right-sidebar/source-control/scm/changes/use-scm-changes-pane'
import {
  ScmChangesScopeMenuContent,
  allScopeDetail,
  uncommittedScopeDetail,
  type ScmChangesScopeMenuData
} from '@/components/right-sidebar/source-control/scm/changes/scm-changes-scope-menu'
import { ALL_CHANGES_SCOPE } from '@/components/right-sidebar/source-control/panel/change-scope'
import {
  SourceControlFilterRow,
  SourceControlFilterToggle
} from '@/components/right-sidebar/source-control/panel/file-filter-controls'
import { TaskFolderUnifiedSourceControl } from '@/components/right-sidebar/source-control/panel/TaskFolderUnifiedSourceControl'
import { useTranslate } from '@/i18n/use-translate'
import type { Translate } from '@/i18n/use-translate'

const noop = (): void => {}
const noopAsync = async (): Promise<void> => {}

const mocks = vi.hoisted(() => {
  const state: {
    selectedKeys: string[]
    activeKey: string | null
    activeRepo: unknown
    reachable: boolean
  } = { selectedKeys: [], activeKey: null, activeRepo: null, reachable: true }
  return {
    selectedKeys: state.selectedKeys,
    activeKey: state.activeKey,
    activeRepo: state.activeRepo,
    reachable: state.reachable,
    statusBar: {
      view: {
        branch: 'main',
        markers: '*',
        detached: false,
        operation: 'unknown',
        rebasing: false,
        sync: {
          action: 'sync',
          ahead: 1,
          behind: 2,
          upstreamName: 'origin/main',
          counts: '2↓ 1↑',
          blockedReason: null
        }
      },
      reachable: true,
      repoId: 'repo-1',
      canWrite: true,
      busyKind: null,
      runSync: () => {},
      onBranchLanded: () => {}
    },
    repositoryActions: {
      busy: false,
      writable: () => false,
      remote: async () => {},
      undoCommit: async () => {},
      abortOperation: async () => {},
      createBranch: async () => {},
      renameBranch: async () => {},
      addRemote: async () => {},
      stash: async () => {},
      applyLatestStash: async () => {},
      createTag: async () => {},
      exclude: async () => {},
      reveal: null,
      copyPath: () => {},
      removeFromParent: null,
      write: async () => {}
    },
    getTaskFolderStatus: vi.fn<(...args: unknown[]) => Promise<MultiRepoWorkspaceStatusSnapshot>>()
  }
})

vi.mock('@/lib/source-control/scm-view/scm-view-store', async (importOriginal) => {
  const actual = await importOriginal<typeof ScmViewStoreModule>()
  return {
    ...actual,
    useScmSelection: () => ({
      selectedKeys: mocks.selectedKeys,
      activeKey: mocks.activeKey
    }),
    useScmActiveRepo: () => mocks.activeRepo
  }
})
vi.mock(
  '@/components/right-sidebar/source-control/scm/repositories/use-repositories-view-state',
  () => ({
    DEFAULT_REPOSITORIES_VISIBLE: 10,
    useRepositoriesViewState: () => ({
      sort: 'discovery' as const,
      setSort: noop,
      visibleRows: 10,
      setVisibleRows: noop,
      expandedOverrides: {},
      setExpanded: noop
    })
  })
)
vi.mock(
  '@/components/right-sidebar/source-control/scm/repositories/submodule-actions-menu',
  () => ({
    useSubmoduleTasks: () => ({}),
    submoduleActionsFor: () => ({ task: null })
  })
)
vi.mock('@/components/status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => mocks.statusBar
}))
vi.mock(
  '@/components/right-sidebar/source-control/scm/repositories/use-repository-actions',
  () => ({
    useRepositoryActions: () => mocks.repositoryActions
  })
)
vi.mock('@/components/right-sidebar/source-control/scm/repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => mocks.reachable
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('@/runtime/source-control/git/runtime-task-folder-client', async (importOriginal) => {
  const actual = await importOriginal<typeof TaskFolderClientModule>()
  return {
    ...actual,
    getTaskFolderStatus: (...args: unknown[]) => mocks.getTaskFolderStatus(...args)
  }
})
vi.mock('@/components/right-sidebar/source-control/panel/TaskFolderPrStatusBadge', () => ({
  TaskFolderPrStatusBadge: () => null
}))
vi.mock('@/components/icons/FileTypeIcon', () => ({
  FileTypeIcon: () => null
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

function makeScan(overrides: Partial<ScmFolderScanState> = {}): ScmFolderScanState {
  return {
    result: {
      folderPath: '/workspace',
      repos: [],
      durationMs: 1,
      maxDepth: 5,
      maxRepos: 100,
      settingsFingerprint: 'fp',
      settingsError: false,
      autorefresh: true,
      autofetch: false,
      autofetchPeriod: 180,
      stopped: false,
      timedOut: false,
      truncated: false
    },
    settingsVerified: true,
    rootVerified: true,
    loading: false,
    scanning: false,
    scanProgress: null,
    stopped: false,
    error: null,
    rescan: noop,
    rescanVersion: 0,
    cancelScan: noop,
    updateRepoBranch: noop,
    ...overrides
  }
}

function makeModel(
  repos: ScmRepo[],
  scan: ScmFolderScanState | null = makeScan(),
  overrides: Partial<ScmRepositoriesModel> = {}
): ScmRepositoriesModel {
  return {
    repos,
    scopeKey: 'folder:workspace-1',
    folder: null,
    nestedSupport: 'ready',
    rootRepoSupported: true,
    scan,
    disconnected: false,
    refreshSettings: null,
    ...overrides
  }
}

function wrap(ui: React.ReactNode) {
  return (
    <TranslationScopeProvider>
      <TooltipProvider>{ui}</TooltipProvider>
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
  window.localStorage.clear()
  mocks.selectedKeys = []
  mocks.activeKey = null
  mocks.activeRepo = null
  mocks.reachable = true
  mocks.getTaskFolderStatus.mockReset()
})

afterEach(async () => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  window.localStorage.clear()
  vi.clearAllMocks()
  document.body.innerHTML = ''
  await setLanguage('en')
  expect(i18n.language).toBe('en')
})

describe('Source Control panel, Repositories and Changes', () => {
  it('switches panel pane titles and toolbar actions between English and Chinese', async () => {
    const repo = makeRepo()
    mocks.selectedKeys = [repo.key]
    mocks.activeKey = repo.key
    mocks.activeRepo = repo
    const model = makeModel([repo], makeScan())

    function HeaderHarness() {
      const repositories = useRepositoriesPaneSpec({ model, refreshRepo: noopAsync })
      const changes = useScmChangesPane({
        repos: [repo],
        refreshRepo: noopAsync,
        layoutKey: 'lang-001'
      })
      return (
        <>
          <ScmPaneHeader
            title={repositories.title}
            collapsed={false}
            bodyId="repos"
            first
            actions={repositories.actions}
            persistentActions={repositories.persistentActions}
            menu={repositories.menu}
            onToggleCollapsed={noop}
          />
          <ScmPaneHeader
            title={changes.title}
            description={changes.description}
            collapsed={false}
            bodyId="changes"
            first={false}
            actions={changes.actions}
            persistentActions={changes.persistentActions}
            menu={changes.menu}
            onToggleCollapsed={noop}
          />
        </>
      )
    }
    render(wrap(<HeaderHarness />))
    expect(screen.getByText('Repositories')).toBeTruthy()
    expect(screen.getByText('Changes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rescan Repositories' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Filter files by name' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'More actions' })).toHaveLength(2)

    await setLanguage('zh')
    expect(screen.getByText('仓库')).toBeTruthy()
    expect(screen.getByText('更改')).toBeTruthy()
    expect(screen.getByRole('button', { name: '重新扫描仓库' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '按文件名筛选' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '更多操作' })).toHaveLength(2)

    await setLanguage('en')
    expect(screen.getByText('Repositories')).toBeTruthy()
  })

  it('switches repository empty scan notices, scanning progress and tree labels between English and Chinese', async () => {
    mocks.selectedKeys = []
    mocks.activeKey = null
    mocks.activeRepo = null
    const model = makeModel([], makeScan({ scanning: true, scanProgress: 3 }))

    function RepositoriesBodyHarness() {
      const spec = useRepositoriesPaneSpec({ model, refreshRepo: noopAsync })
      return <>{spec.children}</>
    }
    render(wrap(<RepositoriesBodyHarness />))
    expect(screen.getByText('Scanning repositories… 3')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
    expect(screen.getByText('No Git repositories found in this folder.')).toBeTruthy()
    expect(screen.getByRole('tree', { name: 'Repositories' })).toBeTruthy()

    await setLanguage('zh')
    expect(screen.getByText('正在扫描仓库… 3')).toBeTruthy()
    expect(screen.getByRole('button', { name: '停止' })).toBeTruthy()
    expect(screen.getByText('此文件夹中未找到 Git 仓库')).toBeTruthy()
    expect(screen.getByRole('tree', { name: '仓库' })).toBeTruthy()
  })

  it('switches repository row actions and disabled host reason between English and Chinese', async () => {
    const repo = makeRepo()
    mocks.reachable = false
    const row = {
      kind: 'repo' as const,
      key: repo.key,
      repo,
      depth: 0,
      expandable: false,
      expanded: false,
      description: null
    }
    render(
      wrap(
        <RepositoryRow
          row={row}
          index={0}
          selected
          active
          tabbable
          showSelectedIcon={false}
          folder={null}
          refreshRepo={noopAsync}
          onRescan={noop}
          submoduleTasks={{
            entries: {},
            copy: {
              action: () => '',
              failed: '',
              done: '',
              cancelled: '',
              stop: '',
              actions: ''
            },
            run: noop,
            cancel: noop
          }}
          onSelect={noop}
          onToggleExpanded={noop}
          onFocusIndex={noop}
        />
      )
    )
    const branchButton = screen.getByTestId('scm-repo-branch')
    expect(branchButton.getAttribute('aria-label')).toBe('Switch branch: main')
    expect(branchButton.getAttribute('aria-disabled')).toBe('true')
    expect(branchButton.getAttribute('title')).toBe(
      'The host is disconnected. Reconnect to manage repositories.'
    )
    expect(
      screen.getByText('The host is disconnected. Reconnect to manage repositories.')
    ).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: 'Synchronize Changes 2↓ 1↑' })
        .getAttribute('aria-disabled')
    ).toBe('true')
    expect(screen.getByRole('button', { name: 'Repository actions' })).toBeTruthy()

    await setLanguage('zh')
    expect(branchButton.getAttribute('aria-label')).toBe('切换分支：main')
    expect(branchButton.getAttribute('title')).toBe('主机已断开连接。重新连接后才能管理仓库。')
    expect(screen.getByText('主机已断开连接。重新连接后才能管理仓库。')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: '同步更改 2↓ 1↑' }).getAttribute('aria-disabled')
    ).toBe('true')
    expect(screen.getByRole('button', { name: '仓库操作' })).toBeTruthy()
  })

  it('switches Changes filter controls and placeholder between English and Chinese', async () => {
    function FilterHarness() {
      const [query, setQuery] = useState('src')
      const [expanded, setExpanded] = useState(true)
      return (
        <>
          <SourceControlFilterToggle
            embedded
            filterQuery={query}
            filterExpanded={expanded}
            onFilterExpandedChange={setExpanded}
          />
          <SourceControlFilterRow
            filterQuery={query}
            filterExpanded={expanded}
            onFilterQueryChange={setQuery}
            onFilterExpandedChange={setExpanded}
          />
        </>
      )
    }
    render(wrap(<FilterHarness />))
    expect(screen.getByRole('button', { name: 'Filter: src' })).toBeTruthy()
    expect(screen.getByPlaceholderText('Filter files…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clear and close filter' })).toBeTruthy()

    await setLanguage('zh')
    expect(screen.getByRole('button', { name: '筛选器：src' })).toBeTruthy()
    expect(screen.getByPlaceholderText('搜索文件...')).toBeTruthy()
    const clear = screen.getByRole('button', { name: '清除并关闭筛选器' })
    expect(clear).toBeTruthy()
    fireEvent.click(clear)
    expect(screen.getByRole('button', { name: '按文件名筛选' })).toBeTruthy()

    await setLanguage('en')
    expect(screen.getByRole('button', { name: 'Filter files by name' })).toBeTruthy()
  })

  it('switches Changes scope counts with singular/plural interpolation and history states between English and Chinese', async () => {
    const baseResult: GitHistoryResult = {
      items: [],
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      hasMore: false,
      limit: 50
    }
    function ScopeMenuHarness({
      files,
      commitsAhead,
      uncommittedFiles,
      historyState
    }: {
      files: number
      commitsAhead: number
      uncommittedFiles: number
      historyState: GitHistoryPanelState
    }) {
      const t: Translate = useTranslate()
      const data: ScmChangesScopeMenuData = {
        scope: ALL_CHANGES_SCOPE,
        onScopeChange: noop,
        menuOpen: true,
        onOpenChange: noop,
        baseRef: null,
        onChangeBaseRef: noop,
        allDetail: allScopeDetail(t, files, commitsAhead),
        uncommittedDetail: uncommittedScopeDetail(t, uncommittedFiles),
        historyContextKey: 'ctx',
        historyState,
        graphSupported: false,
        onOpenGitGraph: noop,
        onRetry: noop
      }
      return (
        <DropdownMenu open>
          <DropdownMenuTrigger asChild>
            <button type="button">open</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <ScmChangesScopeMenuContent data={data} />
          </DropdownMenuContent>
        </DropdownMenu>
      )
    }

    const view = render(
      wrap(
        <ScopeMenuHarness
          files={1}
          commitsAhead={1}
          uncommittedFiles={1}
          historyState={{ status: 'ready', result: baseResult }}
        />
      )
    )
    const allEn = screen.getByRole('menuitemradio', { name: /All changes/ })
    expect(allEn.textContent).toContain('1 file · 1 commit')
    const uncommittedEn = screen.getByRole('menuitemradio', { name: /Uncommitted/ })
    expect(uncommittedEn.textContent).toContain('1 file')
    expect(screen.getByText('Recent commits')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Older history in Git Graph/ })).toBeTruthy()

    view.rerender(
      wrap(
        <ScopeMenuHarness
          files={2}
          commitsAhead={2}
          uncommittedFiles={2}
          historyState={{ status: 'ready', result: baseResult }}
        />
      )
    )
    expect(screen.getByRole('menuitemradio', { name: /All changes/ }).textContent).toContain(
      '2 files · 2 commits'
    )
    expect(screen.getByRole('menuitemradio', { name: /Uncommitted/ }).textContent).toContain(
      '2 files'
    )

    await setLanguage('zh')
    const allZh = screen.getByRole('menuitemradio', { name: /所有更改/ })
    expect(allZh.textContent).toContain('2 个文件 · 2 次提交')
    expect(screen.getByRole('menuitemradio', { name: /未提交/ }).textContent).toContain('2 个文件')
    expect(screen.getByText('最近提交')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /在 Git Graph 中查看更早的历史/ })).toBeTruthy()

    view.rerender(
      wrap(
        <ScopeMenuHarness
          files={1}
          commitsAhead={1}
          uncommittedFiles={0}
          historyState={{ status: 'loading' }}
        />
      )
    )
    expect(screen.getByRole('menuitemradio', { name: /所有更改/ }).textContent).toContain(
      '1 个文件 · 1 次提交'
    )
    expect(screen.getByRole('menuitemradio', { name: /未提交/ }).textContent).toContain('无')
    expect(screen.getByText('正在加载提交…')).toBeTruthy()

    view.rerender(
      wrap(
        <ScopeMenuHarness
          files={2}
          commitsAhead={2}
          uncommittedFiles={2}
          historyState={{ status: 'error', error: 'offline' }}
        />
      )
    )
    expect(screen.getByText('无法加载提交')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '重试' })).toBeTruthy()

    await setLanguage('en')
    expect(screen.getByText("Couldn't load commits.")).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Retry' })).toBeTruthy()
    view.rerender(
      wrap(
        <ScopeMenuHarness
          files={2}
          commitsAhead={2}
          uncommittedFiles={2}
          historyState={{ status: 'error', error: 'offline' }}
        />
      )
    )
    expect(screen.getByText("Couldn't load commits.")).toBeTruthy()
  })

  it('switches multi-repository batch counts, include state and commit area copy between English and Chinese', async () => {
    const snapshot: MultiRepoWorkspaceStatusSnapshot = {
      workspaceRoot: '/workspace/test-work',
      totalChangedFiles: 2,
      scannedAt: 1,
      repositories: [
        {
          rootPath: '/workspace/test-work/app',
          relativePath: 'app',
          displayName: 'app',
          branch: 'main',
          upstream: 'origin/main',
          ahead: 0,
          behind: 0,
          changes: [
            {
              path: 'src/a.ts',
              indexStatus: ' ',
              worktreeStatus: 'M',
              staged: false,
              unstaged: true,
              untracked: false
            }
          ]
        },
        {
          rootPath: '/workspace/test-work/api',
          relativePath: 'api',
          displayName: 'api',
          branch: 'main',
          upstream: 'origin/main',
          ahead: 0,
          behind: 0,
          changes: [
            {
              path: 'src/b.ts',
              indexStatus: ' ',
              worktreeStatus: 'M',
              staged: false,
              unstaged: true,
              untracked: false
            }
          ]
        }
      ]
    }
    mocks.getTaskFolderStatus.mockResolvedValue(snapshot)
    const route: TaskFolderSourceControlRoute = {
      target: { kind: 'environment', environmentId: 'env-104' },
      hostId: toRuntimeExecutionHostId('env-104'),
      worktreeId: 'worktree::/workspace/test-work'
    }
    render(
      wrap(
        <TaskFolderUnifiedSourceControl
          route={route}
          taskFolderRoot="/workspace/test-work"
          members={[
            {
              memberId: 'app',
              displayName: 'app',
              kind: 'git',
              sourcePath: '/src/app',
              checkoutPath: '/workspace/test-work/app',
              relativePath: 'app'
            },
            {
              memberId: 'api',
              displayName: 'api',
              kind: 'git',
              sourcePath: '/src/api',
              checkoutPath: '/workspace/test-work/api',
              relativePath: 'api'
            }
          ]}
          anchorCheckoutPath="/workspace/test-work/anchor"
          anchorContent={<div>anchor</div>}
        />
      )
    )
    expect(await screen.findByText('All repos')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh repositories' })).toBeTruthy()
    expect(screen.getByPlaceholderText('Commit message')).toBeTruthy()
    const commitEn = await screen.findByRole('button', { name: 'Commit (2)' })
    expect(commitEn.getAttribute('aria-description')).toBe('Stage all & commit (2)')
    expect(screen.getByRole('button', { name: 'Push & PR (2)' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Include app in batch' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Include api in batch' })).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Include app in batch' }))
    expect(await screen.findByText('1 of 2 repos included')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Include all' })).toBeTruthy()
    expect(screen.getByText('Excluded')).toBeTruthy()
    const commitOneEn = screen.getByRole('button', { name: 'Commit (1)' })
    expect(commitOneEn.getAttribute('aria-description')).toBe('Stage all & commit (1)')

    await setLanguage('zh')
    expect(screen.getByText('所有仓库')).toBeTruthy()
    expect(screen.getByRole('button', { name: '刷新仓库' })).toBeTruthy()
    expect(screen.getByPlaceholderText('提交消息')).toBeTruthy()
    expect(screen.getByText('已包含 1 / 2 个仓库')).toBeTruthy()
    expect(screen.getByRole('button', { name: '全部包含' })).toBeTruthy()
    expect(screen.getByText('已排除')).toBeTruthy()
    const commitOneZh = screen.getByRole('button', { name: '提交（1）' })
    expect(commitOneZh.getAttribute('aria-description')).toBe('全部暂存并提交（1）')
    expect(screen.getByRole('button', { name: '推送与 PR (1)' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: '在批处理中包含 app' })).toBeTruthy()
  })
})
