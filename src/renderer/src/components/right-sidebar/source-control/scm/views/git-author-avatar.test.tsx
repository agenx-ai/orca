// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../../shared/orca-profiles/constants'
import type { GitContributor } from '../../../../../../../shared/git/contributors/git-contributor'
import type { GitHistoryItem } from '../../../../../../../shared/git/history/git-history-types'
import { gitAuthorAvatarSrc } from '../../../../../../../shared/connector-avatar-scheme'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { CommitNodeActions } from './commits/commit-node-menu'

const toastWarningMock = vi.fn()

vi.mock('sonner', () => ({
  toast: {
    warning: (...args: unknown[]) => toastWarningMock(...args),
    error: vi.fn(),
    success: vi.fn()
  }
}))

vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: ({ content }: { content: string }) => <div>{content}</div>
}))

vi.mock('@/components/editor/git-graph/git-graph-tab-controllers', () => ({
  openGitGraphCommit: vi.fn()
}))

vi.mock('../../sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true })
}))

vi.mock('./scm-inline-action-context', () => ({
  useScmInlineActionContext: () => ({
    current: 'main',
    head: 'head-oid',
    upstream: null,
    remotes: [],
    remotesPending: false,
    hosted: false,
    compareWorkingBlocked: null,
    branchCompareBlocked: null,
    pushToBlocked: null,
    compareHead: async () => {},
    compareWorktree: async () => {}
  })
}))

import { CommitNode } from './commits/commit-node'
import { ContributorNode } from './contributors/contributor-node'

const REPO: ScmRepo = {
  key: 'local::wt-avatar',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-avatar',
  worktreePath: '/repo',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'repo',
  pathLabel: '/repo',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const COMMIT_ITEM: GitHistoryItem = {
  id: '4d22a22df4201c412ca995743c06d284ee14a347',
  parentIds: ['1111111222222233333334444444555555566666'],
  subject: 'Render author avatar',
  message: 'Render author avatar',
  author: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  timestamp: Date.UTC(2026, 11, 16, 10, 0, 0),
  references: []
}

const CONTRIBUTOR: GitContributor = {
  name: 'Grace Hopper',
  email: 'grace@example.com',
  commitCount: 12,
  current: false
}

const COMMIT_ACTIONS: CommitNodeActions = {
  loadCommitFiles: async () => [],
  openHistoryCommitDiff: async () => {},
  openCommitFile: () => {},
  handleCommitAction: () => {}
}

const ORIGINAL_SETTINGS = useAppStore.getState().settings
const ORIGINAL_UPDATE_SETTINGS = useAppStore.getState().updateSettings
const ORIGINAL_API_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, 'api')

function installAvatarApi(
  onAvatarNetworkUnavailable: (listener: (notify: boolean) => void) => () => void
): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      git: { onAvatarNetworkUnavailable }
    }
  })
}

function restoreWindowApi(): void {
  if (ORIGINAL_API_DESCRIPTOR) {
    Object.defineProperty(window, 'api', ORIGINAL_API_DESCRIPTOR)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
}

function setShowAvatars(enabled: boolean, updateSettings?: typeof ORIGINAL_UPDATE_SETTINGS): void {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/home/test'),
      sourceControlShowAvatars: enabled
    },
    ...(updateSettings ? { updateSettings } : {})
  })
}

beforeEach(() => {
  toastWarningMock.mockReset()
  installAvatarApi(() => () => {})
  setShowAvatars(true)
})

afterEach(() => {
  cleanup()
  toastWarningMock.mockReset()
  useAppStore.setState({
    settings: ORIGINAL_SETTINGS,
    updateSettings: ORIGINAL_UPDATE_SETTINGS
  })
  restoreWindowApi()
})

describe('GitAuthorAvatar in CommitNode and ContributorNode', () => {
  it('renders avatar images on commit and contributor rows when enabled and falls back to initials on image load error', () => {
    render(
      <TooltipProvider>
        <CommitNode
          item={COMMIT_ITEM}
          loadCommitFiles={() => {}}
          listId="commits"
          depth={0}
          firstGraphRow
          unpushed={false}
          menuUnpushed={false}
          expanded={false}
          files={undefined}
          loadedAt={Date.UTC(2026, 11, 16, 12, 0, 0)}
          repo={REPO}
          actions={COMMIT_ACTIONS}
          onToggle={() => {}}
        />
        <ContributorNode
          contributor={CONTRIBUTOR}
          scope="head"
          repo={REPO}
          depth={0}
          expanded={false}
          refreshRevision={0}
          commitsBlocked={null}
          commitActions={COMMIT_ACTIONS}
          onToggle={() => {}}
        />
      </TooltipProvider>
    )

    const commitRow = screen.getByTestId('scm-commit-row')
    const contributorRow = screen.getByTestId('scm-contributor-row')
    const commitImg = commitRow.querySelector('img')
    const contributorImg = contributorRow.querySelector('img')

    expect(commitImg?.getAttribute('src')).toBe(gitAuthorAvatarSrc('ada@example.com', 16))
    expect(contributorImg?.getAttribute('src')).toBe(gitAuthorAvatarSrc('grace@example.com', 16))

    if (!(commitImg instanceof HTMLImageElement) || !(contributorImg instanceof HTMLImageElement)) {
      throw new Error('Expected avatar images on both commit and contributor rows')
    }

    fireEvent.error(commitImg)
    expect(commitRow.querySelector('img')).toBeNull()
    expect(commitRow.textContent).toContain('AL')
    expect(contributorRow.querySelector('img')).not.toBeNull()

    fireEvent.error(contributorImg)
    expect(contributorRow.querySelector('img')).toBeNull()
    expect(contributorRow.textContent).toContain('GH')
  })

  it('shows initials without requesting avatar images when sourceControlShowAvatars is false', () => {
    setShowAvatars(false)
    render(
      <TooltipProvider>
        <CommitNode
          item={COMMIT_ITEM}
          loadCommitFiles={() => {}}
          listId="commits"
          depth={0}
          firstGraphRow
          unpushed={false}
          menuUnpushed={false}
          expanded={false}
          files={undefined}
          loadedAt={Date.UTC(2026, 11, 16, 12, 0, 0)}
          repo={REPO}
          actions={COMMIT_ACTIONS}
          onToggle={() => {}}
        />
        <ContributorNode
          contributor={CONTRIBUTOR}
          scope="head"
          repo={REPO}
          depth={0}
          expanded={false}
          refreshRevision={0}
          commitsBlocked={null}
          commitActions={COMMIT_ACTIONS}
          onToggle={() => {}}
        />
      </TooltipProvider>
    )

    const commitRow = screen.getByTestId('scm-commit-row')
    const contributorRow = screen.getByTestId('scm-contributor-row')
    expect(commitRow.querySelector('img')).toBeNull()
    expect(commitRow.textContent).toContain('AL')
    expect(contributorRow.querySelector('img')).toBeNull()
    expect(contributorRow.textContent).toContain('GH')
  })

  it('notifies user with an action to disable avatars after repeated failures and switches rows to initials', async () => {
    vi.resetModules()
    const freshStoreModule = await import('@/store/index')
    const freshAvatarModule = await import('./git-author-avatar')
    const freshCommitModule = await import('./commits/commit-node')
    const freshContributorModule = await import('./contributors/contributor-node')

    let listener: ((notify: boolean) => void) | null = null
    const unsubscribe = vi.fn()
    installAvatarApi((cb) => {
      listener = cb
      return unsubscribe
    })

    const updateSettingsSpy = vi.fn(async () => {})
    const priorSettings = freshStoreModule.useAppStore.getState().settings
    const priorUpdate = freshStoreModule.useAppStore.getState().updateSettings
    freshStoreModule.useAppStore.setState({
      settings: {
        ...getDefaultSettings('/home/test'),
        sourceControlShowAvatars: true
      },
      updateSettings: updateSettingsSpy
    })

    function Harness(): React.JSX.Element {
      freshAvatarModule.useGitAuthorAvatarNetworkNotice()
      return (
        <TooltipProvider>
          <freshCommitModule.CommitNode
            item={COMMIT_ITEM}
            loadCommitFiles={() => {}}
            listId="commits"
            depth={0}
            firstGraphRow
            unpushed={false}
            menuUnpushed={false}
            expanded={false}
            files={undefined}
            loadedAt={Date.UTC(2026, 11, 16, 12, 0, 0)}
            repo={REPO}
            actions={COMMIT_ACTIONS}
            onToggle={() => {}}
          />
          <freshContributorModule.ContributorNode
            contributor={CONTRIBUTOR}
            scope="head"
            repo={REPO}
            depth={0}
            expanded={false}
            refreshRevision={0}
            commitsBlocked={null}
            commitActions={COMMIT_ACTIONS}
            onToggle={() => {}}
          />
        </TooltipProvider>
      )
    }

    try {
      const rendered = render(<Harness />)
      expect(screen.getByTestId('scm-commit-row').querySelector('img')).not.toBeNull()
      expect(screen.getByTestId('scm-contributor-row').querySelector('img')).not.toBeNull()

      act(() => {
        listener?.(true)
      })

      expect(screen.getByTestId('scm-commit-row').querySelector('img')).toBeNull()
      expect(screen.getByTestId('scm-commit-row').textContent).toContain('AL')
      expect(screen.getByTestId('scm-contributor-row').querySelector('img')).toBeNull()
      expect(screen.getByTestId('scm-contributor-row').textContent).toContain('GH')

      expect(toastWarningMock).toHaveBeenCalledTimes(1)
      const [message, options] = toastWarningMock.mock.calls[0] ?? []
      expect(message).toContain('Avatars failed to load repeatedly')
      expect(options).toMatchObject({
        action: { label: 'Turn off avatars' }
      })
      if (
        typeof options === 'object' &&
        options !== null &&
        'action' in options &&
        typeof options.action === 'object' &&
        options.action !== null &&
        'onClick' in options.action &&
        typeof options.action.onClick === 'function'
      ) {
        options.action.onClick()
      } else {
        throw new Error('Expected toast warning action with onClick handler')
      }
      expect(updateSettingsSpy).toHaveBeenCalledWith({ sourceControlShowAvatars: false })

      rendered.unmount()
      expect(unsubscribe).toHaveBeenCalledTimes(1)
    } finally {
      freshStoreModule.useAppStore.setState({
        settings: priorSettings,
        updateSettings: priorUpdate
      })
      vi.resetModules()
    }
  })
})
