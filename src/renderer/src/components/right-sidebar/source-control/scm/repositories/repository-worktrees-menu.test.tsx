// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import type { GitWorktreeListEntry } from '../../../../../../../shared/git/worktrees/git-worktree-list-entry'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'

const mocks = vi.hoisted(() => {
  const translate = (_key: string, fallback: string): string => fallback
  return {
    translate,
    activate: vi.fn(),
    listWorktrees: vi.fn(async (): Promise<GitWorktreeListEntry[]> => []),
    hostAWorktree: {
      id: 'shared-wt',
      repoId: 'repo-shared',
      path: '/work/host-a',
      displayName: 'host-a',
      hostId: 'runtime:env-a',
      branch: 'refs/heads/feature'
    },
    hostBWorktree: {
      id: 'shared-wt',
      repoId: 'repo-shared',
      path: '/work/host-b-only',
      displayName: 'host-b',
      hostId: 'runtime:env-b',
      branch: 'refs/heads/feature'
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
      'repo-shared': [mocks.hostBWorktree, mocks.hostAWorktree]
    },
    getKnownWorktreeById: () => ({ repoId: 'repo-shared' })
  }
  return {
    useAppStore: (selector: (value: typeof state) => unknown) => selector(state)
  }
})
vi.mock('@/runtime/source-control/git/runtime-git-repository-view-client', () => ({
  listRuntimeGitWorktrees: mocks.listWorktrees
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorktree: mocks.activate
}))

import { RepositoryWorktreesMenu } from './repository-worktrees-menu'

const HOST_A = 'runtime:env-a'
const HOST_B = 'runtime:env-b'

const REPO_A: ScmRepo = {
  key: 'runtime:env-a::owner:shared-wt',
  origin: 'owner',
  kind: 'worktree',
  scope: null,
  worktreeId: 'shared-wt',
  worktreePath: '/work/host-a',
  executionHostId: HOST_A,
  connectionId: null,
  target: { kind: 'environment', environmentId: 'env-a' },
  name: 'shared',
  pathLabel: '/work/host-a',
  hostLabel: 'Host A',
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'feature'
}

const LISTED_A: ScmRepo = {
  ...REPO_A,
  key: 'runtime:env-a::listed:shared-wt'
}

const LISTED_B: ScmRepo = {
  ...REPO_A,
  key: 'runtime:env-b::listed:shared-wt',
  executionHostId: HOST_B,
  target: { kind: 'environment', environmentId: 'env-b' },
  hostLabel: 'Host B'
}

function worktreeEntry(path: string, current: boolean): GitWorktreeListEntry {
  return {
    path,
    head: 'abcdef1234567890',
    branch: 'refs/heads/feature',
    detached: false,
    isBare: false,
    isMainWorktree: false,
    locked: false,
    prunable: false,
    isCurrent: current
  }
}

function MenuHarness(): React.JSX.Element {
  return (
    <DropdownMenu open modal={false}>
      <DropdownMenuContent>
        <RepositoryWorktreesMenu repo={REPO_A} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function itemForPath(path: string): HTMLElement {
  const item = document.querySelector<HTMLElement>(`[role="menuitem"][title="${path}"]`)
  if (!item) {
    throw new Error(`Missing worktree item ${path}`)
  }
  return item
}

function resetStore(repos: readonly ScmRepo[], selected: readonly string[], active: string | null) {
  useScmViewStore.setState({
    scopeKey: 'scope:ws',
    persistKey: null,
    repos,
    requestedSelection: selected,
    requestedActive: active,
    anchorKey: null
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listWorktrees.mockResolvedValue([
    worktreeEntry('/work/host-a', true),
    worktreeEntry('/work/host-b-only', false)
  ])
  resetStore([LISTED_B], [LISTED_B.key], LISTED_B.key)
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

describe('repository Worktrees submenu across hosts', () => {
  it('opens only the worktree on the repository host when both hosts reuse the worktree ID', async () => {
    render(<MenuHarness />)
    await waitFor(() => expect(mocks.listWorktrees).toHaveBeenCalledOnce())
    expect(mocks.listWorktrees).toHaveBeenCalledWith({
      target: REPO_A.target,
      worktreeId: 'shared-wt'
    })
    const hostA = await waitFor(() => itemForPath('/work/host-a'))
    const hostB = itemForPath('/work/host-b-only')
    expect(hostA.getAttribute('aria-disabled')).not.toBe('true')
    expect(hostB.getAttribute('aria-disabled')).toBe('true')

    // A listed row for the other host at the same path must not be selected by this host's menu.
    fireEvent.click(hostA)
    expect(mocks.activate).toHaveBeenCalledWith('shared-wt', {
      navigationIntent: 'user-open',
      executionHostId: HOST_A,
      clearSidebarFilters: false
    })
    expect(useScmViewStore.getState().requestedActive).toBe(LISTED_B.key)
    fireEvent.click(hostB)
    expect(mocks.activate).toHaveBeenCalledOnce()

    cleanup()
    mocks.activate.mockClear()
    mocks.listWorktrees.mockClear()
    resetStore([LISTED_B, LISTED_A], [LISTED_B.key], LISTED_B.key)
    render(<MenuHarness />)
    const listedHostA = await waitFor(() => itemForPath('/work/host-a'))
    fireEvent.click(listedHostA)
    expect(mocks.activate).not.toHaveBeenCalled()
    expect(useScmViewStore.getState().requestedActive).toBe(LISTED_A.key)
  })

  it('disables worktrees listing an unconfirmed folder root', async () => {
    resetStore([{ ...LISTED_A, rootVerified: false }], [LISTED_A.key], LISTED_A.key)
    render(<MenuHarness />)
    const listedHostA = await waitFor(() => itemForPath('/work/host-a'))
    expect(listedHostA.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(listedHostA)
    expect(useScmViewStore.getState().requestedActive).toBe(LISTED_A.key)
  })
})
