// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  SubmoduleActionsMenuItems,
  submoduleActionsFor,
  useSubmoduleTasks
} from './submodule-actions-menu'

const mocks = vi.hoisted(() => {
  const progress: {
    active: boolean
    cancelled: boolean
    steps: number
    lastLine: string
    error: string | null
  } = {
    active: true,
    cancelled: false,
    steps: 1,
    lastLine: 'Updating submodule',
    error: null
  }
  const pollers: (() => void)[] = []
  return {
    progress,
    pollers,
    toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
    start: vi.fn(async () => ({ taskId: 'task-1' })),
    cancel: vi.fn(async () => {}),
    read: vi.fn(async () => ({ ...progress })),
    installInterval: vi.fn(({ run }: { run: () => void }) => {
      pollers.push(run)
      return vi.fn()
    })
  }
})

vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))
vi.mock('@/runtime/source-control/git/runtime-git-submodule-client', () => ({
  startRuntimeGitSubmoduleTask: mocks.start,
  cancelRuntimeGitSubmoduleTask: mocks.cancel,
  readRuntimeGitSubmoduleTask: mocks.read,
  runRuntimeGitSubmoduleAction: vi.fn(async () => {})
}))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapability: async () => true,
  runtimeEnvironmentSupportsCapabilities: async () => []
}))
vi.mock('@/lib/window-activity/window-visibility-interval', () => ({
  installWindowVisibilityInterval: mocks.installInterval
}))

const target: RuntimeClientTarget = { kind: 'environment', environmentId: 'env-sub' }
const job = { target, worktreeId: 'wt-parent' }

function Harness({ onFinished }: { onFinished: (key: string) => void }): React.JSX.Element {
  const tasks = useSubmoduleTasks(onFinished)
  const actions = submoduleActionsFor(tasks, 'repo-key', job, () => true)
  return (
    <div>
      <button type="button" onClick={() => tasks.run('repo-key', job, 'update')}>
        start task
      </button>
      <DropdownMenu open modal={false}>
        <DropdownMenuContent>
          <SubmoduleActionsMenuItems actions={actions} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

beforeEach(() => {
  mocks.progress.active = true
  mocks.progress.cancelled = false
  mocks.progress.steps = 1
  mocks.progress.error = null
  mocks.pollers.length = 0
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('submodule task cancellation', () => {
  it('stops the underlying task from the progress Stop item and shows the cancellation notice', async () => {
    const onFinished = vi.fn()
    render(<Harness onFinished={onFinished} />)

    fireEvent.click(screen.getByRole('button', { name: 'start task' }))
    await waitFor(() => expect(screen.getByTestId('folder-submodule-progress')).toBeTruthy())
    expect(mocks.start).toHaveBeenCalledWith(job, 'update')
    expect(screen.getByTestId('folder-submodule-progress').textContent).toContain(
      'Update submodules…'
    )
    expect(mocks.pollers.length).toBeGreaterThan(0)
    const poll = mocks.pollers.at(-1)
    if (!poll) {
      throw new Error('Missing submodule progress poller')
    }
    await act(async () => {
      poll()
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByText('Updating submodule')).toBeTruthy())
    expect(screen.getByTestId('folder-submodule-progress').textContent).toContain('1')

    const stop = screen.getByRole('menuitem', { name: 'Stop submodule action' })
    expect(stop.getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(stop)
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledOnce())
    expect(mocks.cancel).toHaveBeenCalledWith(
      expect.objectContaining({
        target,
        worktreeId: job.worktreeId,
        task: expect.objectContaining({ taskId: 'task-1', action: 'update' })
      }),
      'task-1'
    )
    expect(screen.getByTestId('folder-submodule-progress')).toBeTruthy()

    // The next poll reads the cancelled outcome from the host and clears the progress UI.
    mocks.read.mockResolvedValueOnce({ ...mocks.progress, active: false, cancelled: true })
    await act(async () => {
      poll()
      await Promise.resolve()
      await Promise.resolve()
    })

    await waitFor(() => expect(screen.queryByTestId('folder-submodule-progress')).toBeNull())
    expect(mocks.read).toHaveBeenCalledWith(
      expect.objectContaining({ target, worktreeId: job.worktreeId }),
      'task-1'
    )
    expect(mocks.toast.info).toHaveBeenCalledWith('Submodule action cancelled.')
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(onFinished).not.toHaveBeenCalled()
    expect(screen.getByRole('menuitem', { name: 'Initialize submodules' })).toBeTruthy()
  })
})
