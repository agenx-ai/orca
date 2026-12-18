// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ callRuntimeRpc: vi.fn() }))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.callRuntimeRpc }))
vi.mock('./TaskFolderPrStatusBadge', () => ({ TaskFolderPrStatusBadge: () => null }))
vi.mock('../../../wsl-host-stopped/use-stopped-wsl-host', () => ({
  useWslHostReadOutage: () => null
}))
vi.mock('@/runtime/hosts/display/execution-host-display-label', () => ({
  selectExecutionHostDisplayLabel: () => 'Ubuntu-22.04'
}))
vi.mock('@/store', () => ({
  useAppStore: (selector: (state: unknown) => unknown) => selector({})
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { TaskFolderUnifiedSourceControl } from './TaskFolderUnifiedSourceControl'

const ROOT = '/home/dev/orca/workspaces/test-work'
const member = (name: string) => ({
  memberId: name,
  displayName: name,
  kind: 'git' as const,
  sourcePath: `/home/dev/src/${name}`,
  checkoutPath: `${ROOT}/${name}`,
  relativePath: name
})
describe("a Git-rooted Task Folder's Source Control when the unified read never worked", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  // Before the unified view, this workspace had working single-repo Source Control on every host.
  it.each([
    ['an older host', Object.assign(new Error('Unknown method'), { code: 'method_not_found' })],
    ['a refused first read', Object.assign(new Error('not available'), { code: 'forbidden' })]
  ])('keeps the single-repo view for %s', async (_case, error) => {
    mocks.callRuntimeRpc.mockRejectedValue(error)
    render(
      <TooltipProvider>
        <TaskFolderUnifiedSourceControl
          route={{
            target: { kind: 'environment', environmentId: 'wsl-env' },
            hostId: 'runtime:wsl-env',
            worktreeId: `app::${ROOT}/app`
          }}
          taskFolderRoot={ROOT}
          members={[member('app'), member('api')]}
          anchorCheckoutPath={`${ROOT}/app`}
          anchorContent={<div>single-repo view</div>}
        />
      </TooltipProvider>
    )

    await screen.findByText('single-repo view')
  })
})
