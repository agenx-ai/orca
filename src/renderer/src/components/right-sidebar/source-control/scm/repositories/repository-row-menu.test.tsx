// @vitest-environment happy-dom
import type { TOptions } from 'i18next'
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConfirmationDialogOptions } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import type { ScmRepoStatusBarModel } from '@/components/status-bar/use-scm-repo-status-bar'
import type { ScmStatusBarSync } from '@/components/status-bar/scm-repo-status-view'
import type { GitRemoteEntry } from '../../../../../../../shared/git/remotes/git-remote-entry'
import type { GitStashEntry } from '../../../../../../../shared/git/stash/git-stash'
import type { GitTagEntry } from '../../../../../../../shared/git/tags/git-tag'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'

const mocks = vi.hoisted(() => {
  const translate = (_key: string, fallback: string, params?: TOptions): string => {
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
    agentWorking: false,
    confirm: vi.fn(async (_options: ConfirmationDialogOptions) => true),
    toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
    refreshRepo: vi.fn(async () => {}),
    onExcluded: vi.fn(),
    onSync: vi.fn(),
    switchBranch: vi.fn(async () => ({})),
    renameBranch: vi.fn(async () => {}),
    listBranches: vi.fn(async () => ({
      current: 'feature',
      branches: ['feature', 'other', 'third'],
      upstreams: {}
    })),
    getRefs: vi.fn(async () => []),
    requireHeadMovable: vi.fn(async () => {}),
    requireSwitchable: vi.fn(async () => {}),
    addRemote: vi.fn(async () => {}),
    removeRemote: vi.fn(async () => {}),
    listRemotes: vi.fn(async (): Promise<GitRemoteEntry[]> => [
      { name: 'origin', fetchUrl: 'https://example.com/origin.git', pushUrl: null },
      { name: 'upstream', fetchUrl: 'https://example.com/upstream.git', pushUrl: null }
    ]),
    createTag: vi.fn(async () => {}),
    deleteTag: vi.fn(async () => {}),
    listTags: vi.fn(async (): Promise<GitTagEntry[]> => [
      { name: 'v1', commit: 'tag-commit-1', message: null },
      { name: 'v2', commit: 'tag-commit-2', message: null }
    ]),
    listStashes: vi.fn(async (): Promise<GitStashEntry[]> => []),
    applyStash: vi.fn(async () => ({})),
    dropStash: vi.fn(async () => ({})),
    createStash: vi.fn(async () => {})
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
vi.mock('@/store/index', () => {
  const state = {
    remoteOperations: [],
    agentStatusByPaneKey: {
      projection: {
        summary: () => ({ hasLiveWorking: mocks.agentWorking })
      }
    }
  }
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    {
      getState: () => state,
      getInitialState: () => state,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})
vi.mock('../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('../repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))
vi.mock('../repos/scm-repo-head-move-blocker', () => ({
  requireScmRepoHeadMovable: mocks.requireHeadMovable
}))
vi.mock('../repos/scm-repo-switch-blocker', () => ({
  requireScmRepoSwitchable: mocks.requireSwitchable
}))
vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  switchRuntimeGitBranch: mocks.switchBranch,
  listRuntimeGitBranches: mocks.listBranches
}))
vi.mock('@/runtime/source-control/git/runtime-git-ref-actions-client', () => ({
  renameRuntimeGitBranch: mocks.renameBranch,
  undoRuntimeGitCommit: vi.fn(async () => {}),
  deleteRuntimeGitBranch: vi.fn(async () => {}),
  mergeRuntimeGitRef: vi.fn(async () => ({ outcome: 'landed' })),
  rebaseRuntimeGitOntoRef: vi.fn(async () => ({ outcome: 'landed' }))
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  addRuntimeGitRemote: mocks.addRemote,
  removeRuntimeGitRemote: mocks.removeRemote,
  listRuntimeGitRemotes: mocks.listRemotes
}))
vi.mock('@/runtime/source-control/git/runtime-git-tag-client', () => ({
  createRuntimeGitTag: mocks.createTag,
  deleteRuntimeGitTag: mocks.deleteTag,
  listRuntimeGitTags: mocks.listTags
}))
vi.mock('@/runtime/source-control/git/runtime-git-stash-client', () => ({
  listRuntimeGitStashes: mocks.listStashes,
  applyRuntimeGitStash: mocks.applyStash,
  dropRuntimeGitStash: mocks.dropStash,
  createRuntimeGitStash: mocks.createStash
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitRefs: mocks.getRefs
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  getRuntimeGitUpstreamStatus: vi.fn(async () => ({ hasUpstream: false, ahead: 0, behind: 0 })),
  abortRuntimeGitMerge: vi.fn(async () => {}),
  abortRuntimeGitRebase: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/folder-repos/folder-repos-client', () => ({
  excludeFolderNestedRepo: vi.fn(async () => {})
}))
vi.mock('./repository-worktrees-menu', () => ({ RepositoryWorktreesMenu: () => null }))

import { RepositoryRowMenu } from './repository-row-menu'
import { useRepositoryActions } from './use-repository-actions'
import { ScmWriteGateProvider } from '../repos/scm-write-gate'
import { branchSwitchBlocker } from '../../branches/branch-switch-blocker'
import type { RepositoryChoice } from './repository-choice-prompt'

const REPO: ScmRepo = {
  key: 'local::nested:app',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-app',
  worktreePath: '/workspace/app',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'app',
  pathLabel: 'app',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: { relativePath: 'app', displayName: 'app', depth: 1, branch: 'feature' },
  initialBranch: 'feature'
}

const CONTEXT: RuntimeGitContext = {
  target: { kind: 'local' },
  worktreeId: REPO.worktreeId,
  worktreePath: REPO.worktreePath
}

function makeSummary(overrides: Partial<ScmRepoSummary> = {}): ScmRepoSummary {
  return {
    branch: 'feature',
    detached: false,
    head: '1111111111111111111111111111111111111111',
    ahead: 0,
    behind: 0,
    hasUpstream: false,
    changeCount: 1,
    stagedCount: 0,
    workingTreeCount: 1,
    conflictCount: 0,
    operation: 'unknown',
    readError: null,
    huge: false,
    statusKnown: true,
    ...overrides
  }
}

function makeStatusBar(sync: ScmStatusBarSync | null = null): ScmRepoStatusBarModel {
  return {
    view: {
      branch: 'feature',
      markers: '',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync
    },
    reachable: true,
    repoId: 'repo-a',
    canWrite: true,
    busyKind: null,
    runSync: () => {},
    onBranchLanded: () => {}
  }
}

function MenuHarness({
  summary = makeSummary(),
  status = makeStatusBar()
}: {
  summary?: ScmRepoSummary
  status?: ScmRepoStatusBarModel
}): React.JSX.Element {
  const actions = useRepositoryActions({
    repo: REPO,
    folder: null,
    refreshRepo: mocks.refreshRepo,
    onExcluded: mocks.onExcluded
  })
  return (
    <ScmWriteGateProvider repo={REPO}>
      <TooltipProvider>
        <DropdownMenu open modal={false}>
          <DropdownMenuContent>
            <RepositoryRowMenu
              repo={REPO}
              summary={summary}
              actions={actions}
              status={status}
              onSync={mocks.onSync}
              submodules={null}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    </ScmWriteGateProvider>
  )
}

async function openSubmenu(label: string): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole('menuitem', { name: label }))
  return waitFor(() => {
    const elements = [...document.querySelectorAll('[data-slot="dropdown-menu-sub-content"]')]
    const element = elements.at(-1)
    if (!(element instanceof HTMLElement)) {
      throw new Error(`${label} submenu did not open`)
    }
    return element
  })
}

function menuItemByText(container: HTMLElement, text: string): HTMLElement {
  const label = within(container).getByText(text)
  const item = label.closest<HTMLElement>('[role="menuitem"]')
  if (!item) {
    throw new Error(`No menu item for ${text}`)
  }
  return item
}

function supplyFields(values: Record<string, string>): void {
  mocks.confirm.mockImplementationOnce(async (options: ConfirmationDialogOptions) => {
    options.fields?.onConfirmed(values)
    return true
  })
}

function supplyChoice(verify: (options: readonly RepositoryChoice[]) => string): void {
  mocks.confirm.mockImplementationOnce(async (options: ConfirmationDialogOptions) => {
    const details = options.details
    if (
      !React.isValidElement<{
        options?: readonly RepositoryChoice[]
        onChange?: (value: string) => void
      }>(details) ||
      !details.props.options ||
      !details.props.onChange
    ) {
      throw new Error('Choice prompt did not carry options')
    }
    details.props.onChange(verify(details.props.options))
    return true
  })
}

function stash(index: number, commit: string, message: string): GitStashEntry {
  return {
    index,
    selector: `stash@{${index}}`,
    commit,
    message,
    branch: 'feature',
    date: null
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.agentWorking = false
  mocks.confirm.mockImplementation(async (options: ConfirmationDialogOptions) => {
    if (options.fields) {
      options.fields.onConfirmed({})
    }
    return true
  })
  mocks.listBranches.mockResolvedValue({
    current: 'feature',
    branches: ['feature', 'other', 'third'],
    upstreams: {}
  })
  mocks.listRemotes.mockResolvedValue([
    { name: 'origin', fetchUrl: 'https://example.com/origin.git', pushUrl: null },
    { name: 'upstream', fetchUrl: 'https://example.com/upstream.git', pushUrl: null }
  ])
  mocks.listTags.mockResolvedValue([
    { name: 'v1', commit: 'tag-commit-1', message: null },
    { name: 'v2', commit: 'tag-commit-2', message: null }
  ])
  mocks.listStashes.mockResolvedValue([])
})

afterEach(() => {
  cleanup()
})

describe('repository Branch submenu', () => {
  it('creates, renames and publishes the target branch from the same Branch submenu', async () => {
    render(
      <MenuHarness
        summary={makeSummary({ branch: 'feature' })}
        status={makeStatusBar({
          action: 'publish',
          ahead: 0,
          behind: 0,
          upstreamName: undefined,
          counts: '',
          blockedReason: null
        })}
      />
    )
    const branchMenu = await openSubmenu('Branch')
    expect(within(branchMenu).getByRole('menuitem', { name: 'Create Branch…' })).toBeTruthy()
    expect(within(branchMenu).getByRole('menuitem', { name: 'Rename Branch…' })).toBeTruthy()
    expect(within(branchMenu).getByRole('menuitem', { name: 'Publish Branch' })).toBeTruthy()

    supplyFields({ name: 'topic' })
    fireEvent.click(within(branchMenu).getByRole('menuitem', { name: 'Create Branch…' }))
    await waitFor(() => expect(mocks.switchBranch).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Create Branch…',
        confirmLabel: 'Create',
        fields: expect.objectContaining({
          inputs: [expect.objectContaining({ id: 'name', defaultValue: '' })]
        })
      })
    )
    expect(mocks.requireSwitchable).toHaveBeenCalledWith(expect.any(Function), REPO, true)
    expect(mocks.switchBranch).toHaveBeenCalledWith(CONTEXT, { kind: 'new', name: 'topic' })
    expect(mocks.refreshRepo).toHaveBeenCalledWith(REPO.key)

    supplyFields({ name: 'feature-renamed' })
    fireEvent.click(within(branchMenu).getByRole('menuitem', { name: 'Rename Branch…' }))
    await waitFor(() =>
      expect(mocks.renameBranch).toHaveBeenCalledWith(CONTEXT, 'feature', 'feature-renamed')
    )
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Rename Branch…',
        confirmLabel: 'Rename',
        fields: expect.objectContaining({
          inputs: [expect.objectContaining({ id: 'name', defaultValue: 'feature' })]
        })
      })
    )

    fireEvent.click(within(branchMenu).getByRole('menuitem', { name: 'Publish Branch' }))
    expect(mocks.onSync).toHaveBeenCalledOnce()
  })

  it('disables creating and switching branches with the blocker reason for working agents and conflicts', async () => {
    mocks.agentWorking = true
    render(<MenuHarness summary={makeSummary()} />)
    const agentMenu = await openSubmenu('Branch')
    const agentCreate = menuItemByText(agentMenu, 'Create Branch…')
    expect(agentCreate.getAttribute('aria-disabled')).toBe('true')
    expect(agentCreate.getAttribute('aria-label')).toContain('Wait for the agent to finish.')
    expect(menuItemByText(agentMenu, 'Merge Branch…').getAttribute('aria-disabled')).toBe('true')
    expect(menuItemByText(agentMenu, 'Delete Branch…').getAttribute('aria-disabled')).not.toBe(
      'true'
    )
    fireEvent.click(agentCreate)
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.switchBranch).not.toHaveBeenCalled()

    cleanup()
    mocks.agentWorking = false
    render(<MenuHarness summary={makeSummary({ operation: 'merge' })} />)
    const conflictMenu = await openSubmenu('Branch')
    const conflictCreate = menuItemByText(conflictMenu, 'Create Branch…')
    expect(conflictCreate.getAttribute('aria-disabled')).toBe('true')
    expect(conflictCreate.getAttribute('aria-label')).toContain(
      'Finish or abort the merge before switching branches.'
    )
    expect(menuItemByText(conflictMenu, 'Merge Branch…').getAttribute('aria-disabled')).toBe('true')

    expect(
      branchSwitchBlocker(mocks.translate, {
        agentWorking: false,
        statusKnown: true,
        readError: null,
        operation: 'merge',
        changedCount: 0
      })
    ).toContain('Finish or abort the merge before switching branches.')
    const dirtySwitch = branchSwitchBlocker(mocks.translate, {
      agentWorking: false,
      statusKnown: true,
      readError: null,
      operation: 'unknown',
      changedCount: 2
    })
    expect(dirtySwitch).toContain('Commit or discard 2 changed files before switching branches.')
    expect(
      branchSwitchBlocker(mocks.translate, {
        agentWorking: false,
        statusKnown: true,
        readError: null,
        operation: 'unknown',
        changedCount: 0
      })
    ).toBeNull()
  })
})

describe('repository Remote and Tags submenus', () => {
  it('adds remotes and tags and deletes the picked entry among multiple remote and tag choices', async () => {
    render(<MenuHarness />)

    const remoteMenu = await openSubmenu('Remote')
    expect(within(remoteMenu).getByRole('menuitem', { name: 'Add Remote…' })).toBeTruthy()
    expect(within(remoteMenu).getByRole('menuitem', { name: 'Remove Remote…' })).toBeTruthy()

    supplyFields({ name: 'mirror', url: 'https://example.com/mirror.git' })
    fireEvent.click(within(remoteMenu).getByRole('menuitem', { name: 'Add Remote…' }))
    await waitFor(() =>
      expect(mocks.addRemote).toHaveBeenCalledWith(
        CONTEXT,
        'mirror',
        'https://example.com/mirror.git'
      )
    )
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Add Remote…',
        confirmLabel: 'Add',
        fields: expect.objectContaining({
          inputs: [
            expect.objectContaining({ id: 'name', defaultValue: 'origin' }),
            expect.objectContaining({ id: 'url' })
          ]
        })
      })
    )

    supplyChoice((options) => {
      expect(options).toEqual([
        { value: 'origin', label: 'origin' },
        { value: 'upstream', label: 'upstream' }
      ])
      return 'upstream'
    })
    fireEvent.click(within(remoteMenu).getByRole('menuitem', { name: 'Remove Remote…' }))
    await waitFor(() => expect(mocks.removeRemote).toHaveBeenCalledWith(CONTEXT, 'upstream'))
    expect(mocks.removeRemote).toHaveBeenCalledOnce()
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Remove Remote…',
        confirmLabel: 'Remove Remote',
        confirmVariant: 'destructive'
      })
    )

    const tagsMenu = await openSubmenu('Tags')
    expect(within(tagsMenu).getByRole('menuitem', { name: 'Create Tag…' })).toBeTruthy()
    expect(within(tagsMenu).getByRole('menuitem', { name: 'Delete Tag…' })).toBeTruthy()

    supplyFields({ name: 'v3', message: 'release 3' })
    fireEvent.click(within(tagsMenu).getByRole('menuitem', { name: 'Create Tag…' }))
    await waitFor(() => expect(mocks.createTag).toHaveBeenCalledWith(CONTEXT, 'v3', 'release 3'))
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Create Tag…',
        confirmLabel: 'Create',
        fields: expect.objectContaining({
          inputs: [
            expect.objectContaining({ id: 'name' }),
            expect.objectContaining({ id: 'message' })
          ]
        })
      })
    )

    supplyChoice((options) => {
      expect(options).toEqual([
        { value: 'v1', label: 'v1' },
        { value: 'v2', label: 'v2' }
      ])
      return 'v2'
    })
    fireEvent.click(within(tagsMenu).getByRole('menuitem', { name: 'Delete Tag…' }))
    await waitFor(() => expect(mocks.deleteTag).toHaveBeenCalledWith(CONTEXT, 'v2'))
    expect(mocks.deleteTag).toHaveBeenCalledOnce()
    expect(mocks.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Delete Tag…',
        confirmLabel: 'Delete Tag',
        confirmVariant: 'destructive'
      })
    )
  })
})

describe('repository latest stash', () => {
  it('applies and pops the OID that was newest when the Stash submenu opened even if the order changes', async () => {
    const newest = stash(0, 'commit-a', 'latest work')
    const older = stash(1, 'commit-b', 'older work')
    mocks.listStashes.mockResolvedValue([newest, older])
    render(<MenuHarness />)
    const stashMenu = await openSubmenu('Stash')
    await waitFor(() => expect(mocks.listStashes).toHaveBeenCalledOnce())
    const applyLatest = within(stashMenu).getByRole('menuitem', { name: 'Apply Latest Stash' })
    await waitFor(() => expect(applyLatest.getAttribute('aria-disabled')).not.toBe('true'))
    expect(within(stashMenu).getByRole('menuitem', { name: 'Pop Latest Stash' })).toBeTruthy()

    // Another writer pushes a stash after the submenu opened: the captured OID must not drift.
    mocks.listStashes.mockResolvedValue([
      stash(0, 'commit-new', 'pushed later'),
      stash(1, 'commit-a', 'latest work')
    ])
    fireEvent.click(applyLatest)
    await waitFor(() =>
      expect(mocks.applyStash).toHaveBeenCalledWith(CONTEXT, 0, false, 'commit-a')
    )
    expect(mocks.listStashes).toHaveBeenCalledOnce()
    expect(mocks.toast.success).toHaveBeenCalledWith('Stash applied.')

    cleanup()
    mocks.applyStash.mockClear()
    mocks.listStashes.mockClear()
    mocks.toast.success.mockClear()
    mocks.listStashes.mockResolvedValue([newest, older])
    render(<MenuHarness />)
    const popMenu = await openSubmenu('Stash')
    const popLatest = within(popMenu).getByRole('menuitem', { name: 'Pop Latest Stash' })
    await waitFor(() => expect(popLatest.getAttribute('aria-disabled')).not.toBe('true'))
    mocks.listStashes.mockResolvedValue([stash(0, 'commit-new', 'pushed later'), newest, older])
    fireEvent.click(popLatest)
    await waitFor(() => expect(mocks.applyStash).toHaveBeenCalledWith(CONTEXT, 0, true, 'commit-a'))
    expect(mocks.listStashes).toHaveBeenCalledOnce()
  })
})

describe('list reads on a stopped WSL distro', () => {
  it('lets the picks start the distro but not the read made by opening the Stash submenu', async () => {
    mocks.listStashes.mockResolvedValue([stash(0, 'commit-a', 'work')])
    mocks.confirm.mockResolvedValue(false)
    render(<MenuHarness />)
    const stashMenu = await openSubmenu('Stash')
    await waitFor(() => expect(mocks.listStashes).toHaveBeenCalledOnce())
    expect(mocks.listStashes.mock.calls[0]).toHaveLength(1)

    for (const name of ['Apply Stash…', 'Pop Stash…', 'Drop Stash…']) {
      mocks.listStashes.mockClear()
      fireEvent.click(within(stashMenu).getByRole('menuitem', { name }))
      await waitFor(() => expect(mocks.listStashes).toHaveBeenCalledWith(CONTEXT, true))
    }
    const tagsMenu = await openSubmenu('Tags')
    fireEvent.click(within(tagsMenu).getByRole('menuitem', { name: 'Delete Tag…' }))
    await waitFor(() => expect(mocks.listTags).toHaveBeenCalledWith(CONTEXT, true))
    const remoteMenu = await openSubmenu('Remote')
    fireEvent.click(within(remoteMenu).getByRole('menuitem', { name: 'Remove Remote…' }))
    await waitFor(() => expect(mocks.listRemotes).toHaveBeenCalledWith(CONTEXT, true))
  })

  it('keeps Apply and Pop Latest off until a pick has started the distro and the menu reopens', async () => {
    let running = false
    mocks.listStashes.mockImplementation(async (...args: unknown[]) => {
      running ||= args[1] === true
      if (!running) {
        throw new Error("WSL distro 'Ubuntu' is not running.")
      }
      return [stash(0, 'commit-a', 'work')]
    })
    mocks.confirm.mockResolvedValue(false)
    const latestDisabled = (menu: HTMLElement): (string | null)[] =>
      ['Apply Latest Stash', 'Pop Latest Stash'].map((name) =>
        within(menu).getByRole('menuitem', { name }).getAttribute('aria-disabled')
      )

    render(<MenuHarness />)
    const stopped = await openSubmenu('Stash')
    await waitFor(() => expect(mocks.listStashes).toHaveBeenCalledOnce())
    await act(async () => {})
    expect(latestDisabled(stopped)).toEqual(['true', 'true'])
    fireEvent.click(within(stopped).getByRole('menuitem', { name: 'Apply Latest Stash' }))
    expect(mocks.applyStash).not.toHaveBeenCalled()

    fireEvent.click(within(stopped).getByRole('menuitem', { name: 'Apply Stash…' }))
    await waitFor(() => expect(running).toBe(true))
    cleanup()
    render(<MenuHarness />)
    const reopened = await openSubmenu('Stash')
    await waitFor(() => expect(latestDisabled(reopened)).not.toContain('true'))
  })
})
