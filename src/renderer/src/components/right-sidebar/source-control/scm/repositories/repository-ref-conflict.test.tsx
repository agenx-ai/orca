// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { GitCommitActionResult } from '../../../../../../../shared/git/commands/git-commit-action'
import { useScmViewStore, resolveScmSelection } from '@/lib/source-control/scm-view/scm-view-store'
import { subscribeScmPaneReveal } from '../panes/scm-pane-reveal'
import { registerScmChangesNode } from '../changes/scm-changes-commit-requests'

const mocks = vi.hoisted(() => {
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
    confirm: vi.fn(async () => true),
    listBranches: vi.fn(async () => ({
      current: 'feature',
      branches: ['feature', 'topic'],
      upstreams: {}
    })),
    refs: vi.fn(async () => []),
    merge: vi.fn(async (): Promise<GitCommitActionResult> => ({ outcome: 'conflicted' })),
    rebase: vi.fn(async (): Promise<GitCommitActionResult> => ({ outcome: 'conflicted' })),
    headMovable: vi.fn(async () => {}),
    toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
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
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => mocks.confirm
}))
vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: mocks.listBranches
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitRefs: mocks.refs
}))
vi.mock('@/runtime/source-control/git/runtime-git-ref-actions-client', () => ({
  mergeRuntimeGitRef: mocks.merge,
  rebaseRuntimeGitOntoRef: mocks.rebase,
  deleteRuntimeGitBranch: vi.fn(async () => {}),
  renameRuntimeGitBranch: vi.fn(async () => {}),
  undoRuntimeGitCommit: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  listRuntimeGitRemotes: vi.fn(async () => []),
  removeRuntimeGitRemote: vi.fn(async () => {}),
  addRuntimeGitRemote: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/git/runtime-git-stash-client', () => ({
  listRuntimeGitStashes: vi.fn(async () => []),
  applyRuntimeGitStash: vi.fn(async () => ({})),
  dropRuntimeGitStash: vi.fn(async () => ({})),
  createRuntimeGitStash: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/git/runtime-git-tag-client', () => ({
  listRuntimeGitTags: vi.fn(async () => []),
  deleteRuntimeGitTag: vi.fn(async () => {}),
  createRuntimeGitTag: vi.fn(async () => {})
}))
vi.mock('../repos/scm-repo-head-move-blocker', () => ({
  requireScmRepoHeadMovable: mocks.headMovable
}))

import { useRepositoryRefActions } from './use-repository-ref-actions'

function makeRepo(name: string): ScmRepo {
  return {
    key: `local::nested:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `wt-${name}`,
    worktreePath: `/workspace/${name}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'feature' },
    initialBranch: 'feature'
  }
}

const REPO_A = makeRepo('alpha')
const REPO_B = makeRepo('beta')
const CONTEXT_B: RuntimeGitContext = {
  target: REPO_B.target ?? { kind: 'local' },
  worktreeId: REPO_B.worktreeId,
  worktreePath: REPO_B.worktreePath
}

function setSelection(repoA: ScmRepo, repoB: ScmRepo, selected: string[], active: string): void {
  useScmViewStore.setState({
    scopeKey: 'scope:ws',
    persistKey: null,
    repos: [repoA, repoB],
    requestedSelection: selected,
    requestedActive: active,
    anchorKey: null
  })
}

function selection(): { selectedKeys: string[]; activeKey: string | null } {
  const state = useScmViewStore.getState()
  return resolveScmSelection(state.repos, state.requestedSelection, state.requestedActive)
}

type Outcome = { message: string | null; warning?: string } | void

function makeWrite(outcomes: Outcome[]) {
  return vi.fn(async (work: (context: RuntimeGitContext) => Promise<Outcome>): Promise<void> => {
    outcomes.push(await work(CONTEXT_B))
  })
}

let revealCalls: string[] = []
let unsubscribeReveal: (() => void) | null = null

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listBranches.mockResolvedValue({
    current: 'feature',
    branches: ['feature', 'topic'],
    upstreams: {}
  })
  mocks.merge.mockResolvedValue({ outcome: 'conflicted' })
  mocks.rebase.mockResolvedValue({ outcome: 'conflicted' })
  revealCalls = []
  unsubscribeReveal = subscribeScmPaneReveal((id) => revealCalls.push(id))
  setSelection(REPO_A, REPO_B, [REPO_A.key], REPO_A.key)
})

afterEach(() => {
  unsubscribeReveal?.()
  unsubscribeReveal = null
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

describe('repository ref actions on unselected repositories', () => {
  it('reveals, selects and expands the conflicting target repository for merge and rebase', async () => {
    const outcomes: Outcome[] = []
    const write = makeWrite(outcomes)
    const { result } = renderHook(() => useRepositoryRefActions(REPO_B, write))
    const expandSpy = vi.fn()
    const unregisterExpander = registerScmChangesNode(REPO_B.key, expandSpy)

    await act(async () => {
      await result.current.mergeBranch()
    })

    expect(mocks.listBranches).toHaveBeenCalledWith(CONTEXT_B, true)
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Merge Branch…', confirmLabel: 'Merge' })
    )
    expect(mocks.merge).toHaveBeenCalledWith(CONTEXT_B, 'refs/heads/topic')
    expect(revealCalls).toEqual(['changes'])
    expect(selection()).toEqual({
      selectedKeys: [REPO_A.key, REPO_B.key],
      activeKey: REPO_B.key
    })
    expect(expandSpy).toHaveBeenCalledOnce()
    expect(outcomes[0]).toEqual({
      message: null,
      warning: 'Resolve the conflicts in Source Control, then continue or abort the operation.'
    })

    // A repository whose Changes node is not mounted yet expands through a later registration.
    unregisterExpander()
    setSelection(REPO_A, REPO_B, [REPO_A.key], REPO_A.key)
    await act(async () => {
      await result.current.rebaseBranch()
    })
    expect(mocks.rebase).toHaveBeenCalledWith(CONTEXT_B, 'refs/heads/topic')
    expect(revealCalls).toEqual(['changes', 'changes'])
    expect(selection()).toEqual({
      selectedKeys: [REPO_A.key, REPO_B.key],
      activeKey: REPO_B.key
    })
    const lateExpand = vi.fn()
    const unregisterLate = registerScmChangesNode(REPO_B.key, lateExpand)
    expect(lateExpand).toHaveBeenCalledOnce()
    unregisterLate()
  })
})

it('merges on a stopped WSL distro once the branch read has started it', async () => {
  let running = false
  mocks.listBranches.mockImplementation(async () => {
    await Promise.resolve()
    running = true
    return { current: 'feature', branches: ['feature', 'topic'], upstreams: {} }
  })
  mocks.refs.mockImplementation(async () => {
    if (!running) {
      throw new Error("WSL distro 'Ubuntu' is not running.")
    }
    return []
  })
  const { result } = renderHook(() => useRepositoryRefActions(REPO_B, makeWrite([])))

  await act(async () => result.current.mergeBranch())

  expect(mocks.toast.error).not.toHaveBeenCalled()
  expect(mocks.merge).toHaveBeenCalledWith(CONTEXT_B, 'refs/heads/topic')
})
