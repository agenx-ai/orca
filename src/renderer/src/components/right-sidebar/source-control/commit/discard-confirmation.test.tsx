// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  discardStaged: vi.fn(async (): Promise<{ keptWorktreePaths: string[] }> => ({
    keptWorktreePaths: []
  })),
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn()
  }
}))

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', () => ({
  discardStagedRuntimeGitPaths: mocks.discardStaged
}))
vi.mock('./git-path-mutation-editor-hold', () => ({
  runGitPathMutationWithEditorsHeld: async (
    _context: unknown,
    _paths: readonly string[],
    work: () => Promise<unknown>
  ) => work()
}))

import { useSourceControlDiscardConfirmation } from './use-discard-confirmation'
import { SourceControlDiscardDialog } from './discard-dialog'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'

const ENTRY: GitStatusEntry = { path: 'src/page.ts', status: 'modified', area: 'unstaged' }
const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}

function hookArgs(overrides: Record<string, unknown> = {}) {
  return {
    activeRepoTarget: { kind: 'local' as const },
    activeWorktreeId: 'wt',
    worktreePath: '/repo',
    grouped: { staged: [], unstaged: [ENTRY], untracked: [] },
    isExecutingBulk: false,
    setIsExecutingBulk: NOOP,
    clearSelection: NOOP,
    discardMany: vi.fn(async () => ({ refused: [] })),
    discardSingle: vi.fn(async () => {}),
    refreshActiveGitStatusAfterMutation: NOOP_ASYNC,
    ...overrides
  }
}

beforeEach(() => {
  mocks.discardStaged.mockClear()
  Object.values(mocks.toast).forEach((spy) => spy.mockClear())
})

afterEach(cleanup)

describe('Discard confirmation and locked selection', () => {
  it('keeps the target untouched when the discard confirmation is cancelled through its dialog', async () => {
    const discardMany = vi.fn(async () => ({ refused: [] }))
    const discardSingle = vi.fn(async () => {})
    const refresh = vi.fn(async () => {})
    const clearSelection = vi.fn()

    function Harness(): React.JSX.Element {
      const discard = useSourceControlDiscardConfirmation(
        hookArgs({
          discardMany,
          discardSingle,
          refreshActiveGitStatusAfterMutation: refresh,
          clearSelection
        })
      )
      return (
        <div>
          <button type="button" onClick={() => discard.requestDiscardEntry(ENTRY)}>
            discard entry
          </button>
          <button
            type="button"
            onClick={() => discard.requestDiscardPaths('unstaged', ['src/page.ts'])}
          >
            discard paths
          </button>
          <output data-testid="pending">{discard.pendingDiscard ? 'pending' : 'none'}</output>
          <SourceControlDiscardDialog
            pendingDiscard={discard.pendingDiscard}
            onCancel={discard.cancelPendingDiscard}
            onConfirm={discard.confirmPendingDiscard}
          />
        </div>
      )
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'discard entry' }))
    expect(screen.getByTestId('pending').textContent).toBe('pending')
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByTestId('pending').textContent).toBe('none'))
    expect(discardSingle).not.toHaveBeenCalled()
    expect(discardMany).not.toHaveBeenCalled()
    expect(mocks.discardStaged).not.toHaveBeenCalled()
    expect(refresh).not.toHaveBeenCalled()
    expect(clearSelection).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'discard paths' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByTestId('pending').textContent).toBe('none'))
    expect(discardMany).not.toHaveBeenCalled()
    expect(discardSingle).not.toHaveBeenCalled()
  })

  it('discards the pending paths only after confirming, then refreshes and clears selection', async () => {
    const discardMany = vi.fn(async () => ({ refused: [] }))
    const discardSingle = vi.fn(async () => {})
    const refresh = vi.fn(async () => {})
    const clearSelection = vi.fn()
    const { result } = renderHook(() =>
      useSourceControlDiscardConfirmation(
        hookArgs({
          discardMany,
          discardSingle,
          refreshActiveGitStatusAfterMutation: refresh,
          clearSelection
        })
      )
    )

    act(() => result.current.requestDiscardEntry(ENTRY))
    expect(result.current.pendingDiscard).toMatchObject({ kind: 'entry', entry: ENTRY })
    act(() => result.current.cancelPendingDiscard())
    expect(result.current.pendingDiscard).toBeNull()
    expect(discardSingle).not.toHaveBeenCalled()

    act(() => result.current.requestDiscardEntry(ENTRY))
    act(() => result.current.confirmPendingDiscard())
    await waitFor(() => expect(discardSingle).toHaveBeenCalledWith('src/page.ts'))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())

    act(() => result.current.requestDiscardPaths('unstaged', ['src/page.ts']))
    act(() => result.current.confirmPendingDiscard())
    await waitFor(() => expect(discardMany).toHaveBeenCalledWith(['src/page.ts']))
    await waitFor(() => expect(clearSelection).toHaveBeenCalled())
  })
})
