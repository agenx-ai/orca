// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { BranchNodeActions } from './branch-node-menu'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'

type InlineMock = {
  remotes: { name: string; fetchUrl: string; pushUrl: string | null }[]
  remotesPending: boolean
  fastForwardBlocked: string | null
  branchCompareBlocked: string | null
  compareWorkingBlocked: string | null
  pushToBlocked: string | null
  hosted: boolean
  current: string | null
  head: string | null
  upstream: null
  upstreamSettled: boolean
  compareHead: ReturnType<typeof vi.fn>
  compareWorktree: ReturnType<typeof vi.fn>
}

type Mocks = {
  translate: (_key: string, fallback: string, params?: Record<string, string | number>) => string
  inline: InlineMock
  activate: ReturnType<typeof vi.fn>
  openHttp: ReturnType<typeof vi.fn>
  actions: BranchNodeActions
}

const mocks = vi.hoisted((): Mocks => {
  const translate = (
    _key: string,
    fallback: string,
    params?: Record<string, string | number>
  ): string => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
  return {
    translate,
    inline: {
      remotes: [],
      remotesPending: false,
      fastForwardBlocked: null,
      branchCompareBlocked: null,
      compareWorkingBlocked: null,
      pushToBlocked: null,
      hosted: false,
      current: null,
      head: null,
      upstream: null,
      upstreamSettled: true,
      compareHead: vi.fn(async () => {}),
      compareWorktree: vi.fn(async () => {})
    },
    activate: vi.fn(),
    openHttp: vi.fn(),
    actions: {
      switchTo: vi.fn(),
      compareWithHead: vi.fn(),
      compareWithUpstream: vi.fn(),
      compareWith: vi.fn(),
      merge: vi.fn(),
      rebase: vi.fn(),
      push: vi.fn(),
      fetchBranch: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      removeRemote: vi.fn(),
      switchBusy: false,
      writeBusy: false,
      compareBlockedReason: null
    }
  }
})

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => mocks.translate,
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: mocks.translate,
  getIntlLocale: () => 'en-US'
}))
vi.mock('@/store/index', () => {
  const state = {
    worktreesByRepo: {
      'repo-a': [
        {
          id: 'wt-feature-cat',
          path: '/workspace/feature',
          hostId: 'local',
          runtimeOwnerEnvironmentId: null,
          isBare: false,
          isMainWorktree: false,
          displayName: 'feature',
          branch: 'refs/heads/feature',
          head: 'abc123'
        }
      ]
    },
    getKnownWorktreeById: () => ({ repoId: 'repo-a' })
  }
  const useAppStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state, subscribe: () => () => {} }
  )
  return { useAppStore }
})
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorktree: mocks.activate
}))
vi.mock('@/lib/browser/navigation/app-http-link-open', () => ({
  openAppHttpLink: mocks.openHttp
}))
vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => mocks.inline
}))

import { BranchInlineActions } from './branch-inline-actions'

const REPO: ScmRepo = {
  key: 'local::wt-main',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-main',
  worktreePath: '/workspace/main',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'repo',
  pathLabel: '/workspace/main',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const OCCUPIED_BRANCH: GitHistoryItemRef = {
  id: 'refs/heads/feature',
  name: 'feature',
  category: 'branches',
  worktreePath: '/workspace/feature'
}

const TRACKED_BRANCH: GitHistoryItemRef = {
  id: 'refs/heads/feature',
  name: 'feature',
  category: 'branches',
  upstream: {
    name: 'origin/topic',
    remote: 'origin',
    remoteRef: 'refs/heads/topic',
    ahead: 0,
    behind: 1
  }
}

const SOURCE = { kind: 'local' as const, current: false, actions: mocks.actions }

function renderInline(branch: GitHistoryItemRef): void {
  render(
    <TooltipProvider>
      <BranchInlineActions branch={branch} repo={REPO} source={SOURCE} />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.inline.remotes = []
  mocks.inline.fastForwardBlocked = null
  mocks.inline.branchCompareBlocked = null
  mocks.inline.compareWorkingBlocked = null
  vi.mocked(mocks.actions.fetchBranch).mockClear()
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
})

afterEach(() => {
  cleanup()
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
})

describe('branch inline actions', () => {
  it('opens the occupied branch worktree in the catalog from its Open Worktree button', () => {
    renderInline(OCCUPIED_BRANCH)
    const open = screen.getByTestId('scm-branch-open-worktree')
    expect(open.getAttribute('aria-label')).toBe('Open Worktree')
    expect(screen.queryByTestId('scm-branch-checkout')).toBeNull()
    expect(screen.queryByTestId('scm-branch-create-review')).toBeNull()

    fireEvent.click(open)
    expect(mocks.activate).toHaveBeenCalledWith('wt-feature-cat', {
      navigationIntent: 'user-open',
      executionHostId: 'local',
      clearSidebarFilters: false
    })
    expect(mocks.activate).toHaveBeenCalledOnce()
  })

  it('opens the hosted create-review link and routes Pull for a tracked non-current branch to fast-forward', () => {
    mocks.inline.remotes = [
      { name: 'origin', fetchUrl: 'git@github.com:example/project.git', pushUrl: null }
    ]
    renderInline(TRACKED_BRANCH)
    const pull = screen.getByTestId('scm-branch-pull')
    expect(screen.queryByTestId('scm-branch-fetch')).toBeNull()
    fireEvent.click(pull)
    expect(mocks.actions.fetchBranch).toHaveBeenCalledWith('origin', 'topic', 'feature')

    const review = screen.getByTestId('scm-branch-create-review')
    expect(review.getAttribute('aria-label')).toBe('Create Pull Request…')
    fireEvent.click(review)
    expect(mocks.openHttp).toHaveBeenCalledWith(
      'https://github.com/example/project/compare/topic?expand=1'
    )
    expect(mocks.openHttp).toHaveBeenCalledOnce()
    expect(mocks.actions.push).not.toHaveBeenCalled()
  })
})
