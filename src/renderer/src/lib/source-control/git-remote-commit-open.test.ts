import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openAppHttpLink: vi.fn(() => 'orca-browser')
}))

vi.mock('@/lib/browser/navigation/app-http-link-open', () => ({
  openAppHttpLink: mocks.openAppHttpLink
}))

import {
  gitRemoteCommitOpenFailureMessage,
  openGitRemoteCommitPage
} from './git-remote-commit-open'

const URL = 'https://github.com/example/repo/commit/abc'

describe('openGitRemoteCommitPage', () => {
  beforeEach(() => {
    mocks.openAppHttpLink.mockClear()
  })

  it('opens a nested folder repo commit in its folder workspace browser', async () => {
    await openGitRemoteCommitPage('nested:folder%3Af1:packages%2Fapi', URL)

    expect(mocks.openAppHttpLink).toHaveBeenCalledWith(URL, {
      worktreeId: 'folder:f1',
      destination: 'orca'
    })
  })

  it('reports the diagnostic reason behind a generic browser failure', () => {
    const error = new Error('Unable to open URL.', {
      cause: new Error('Browser tab failed.', { cause: new Error('no active worktree route') })
    })

    const message = gitRemoteCommitOpenFailureMessage(error)
    expect(message).toContain('no active worktree route')
    expect(message).not.toContain('Unable to open URL.')
    expect(message).not.toContain('Browser tab failed.')
  })
})
