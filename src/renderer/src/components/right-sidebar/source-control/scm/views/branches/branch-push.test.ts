import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import type { ScmViewConfirmOptions } from '../scm-view-confirm-dialog'
import type { ScmViewWrite } from '../use-scm-view-write'

const client = vi.hoisted(() => ({
  listRuntimeGitBranches: vi.fn(),
  listRuntimeGitRemotes: vi.fn(),
  pushRuntimeGitRef: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: client.listRuntimeGitBranches
}))

vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  listRuntimeGitRemotes: client.listRuntimeGitRemotes,
  pushRuntimeGitRef: client.pushRuntimeGitRef
}))

import type { ScmRepo } from '../../repos/scm-repo-types'
import { pushScmBranch } from './scm-branch-push'

const t: Translate = (_key, fallback, params) => {
  if (!params) {
    return fallback
  }
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    fallback
  )
}

const repo: ScmRepo = {
  key: 'local::nested:push-menu',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'nested:push-menu',
  worktreePath: '/workspace/push-menu',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'push-menu',
  pathLabel: 'push-menu',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const context: RuntimeGitContext = {
  target: { kind: 'local' },
  worktreeId: repo.worktreeId,
  worktreePath: repo.worktreePath
}

const remote = (name: string): GitRemoteEntry => ({
  name,
  fetchUrl: `ssh://host/${name}.git`,
  pushUrl: null
})

const branch = (overrides: Partial<GitHistoryItemRef> = {}): GitHistoryItemRef => ({
  id: 'refs/heads/topic',
  name: 'topic',
  category: 'branches',
  ...overrides
})

type ChosenCall = {
  title: string
  description?: string
  subject?: string
  confirmLabel: string
  choice: { label: string; options: readonly string[] }
}

function makeWrite(): {
  write: ScmViewWrite
  outcomes: { success: string; failed: string }[]
} {
  const outcomes: { success: string; failed: string }[] = []
  const write: ScmViewWrite = {
    busy: false,
    blocked: null,
    run: async (work, success, failed) => {
      outcomes.push({ success, failed })
      await work(context)
      return true
    }
  }
  return { write, outcomes }
}

beforeEach(() => {
  client.listRuntimeGitBranches.mockReset()
  client.listRuntimeGitRemotes.mockReset()
  client.pushRuntimeGitRef.mockReset()
  client.pushRuntimeGitRef.mockResolvedValue(undefined)
})

describe('pushScmBranch menu publishing', () => {
  it('resolves a short upstream name through the remote list on an older host and pushes that remote', async () => {
    client.listRuntimeGitBranches.mockResolvedValue({
      current: 'topic',
      branches: ['main', 'topic'],
      upstreams: { topic: { name: 'origin/topic', ahead: 1, behind: 0 } }
    })
    client.listRuntimeGitRemotes.mockResolvedValue([remote('origin'), remote('mirror')])
    const { write, outcomes } = makeWrite()
    const choose = vi.fn(async (_options: ScmViewConfirmOptions) => null)

    await pushScmBranch(
      t,
      repo,
      branch({ upstream: { name: 'origin/topic', ahead: 1, behind: 0 } }),
      write,
      choose,
      'failed'
    )

    expect(client.listRuntimeGitBranches).toHaveBeenCalledWith(context, true)
    expect(client.listRuntimeGitRemotes).toHaveBeenCalledWith(context)
    expect(client.pushRuntimeGitRef).toHaveBeenCalledTimes(1)
    expect(client.pushRuntimeGitRef).toHaveBeenCalledWith(context, 'origin', {
      kind: 'branch',
      name: 'topic'
    })
    expect(choose).not.toHaveBeenCalled()
    expect(outcomes).toEqual([{ success: 'Pushed topic to origin.', failed: 'failed' }])
  })

  it('asks which remote to publish a branch to when several exist and pushes only the picked one', async () => {
    client.listRuntimeGitBranches.mockResolvedValue({
      current: 'main',
      branches: ['main', 'topic'],
      upstreams: {}
    })
    client.listRuntimeGitRemotes.mockResolvedValue([remote('origin'), remote('backup')])
    const chosen: ChosenCall[] = []
    const choose = vi.fn(async (options: ChosenCall) => {
      chosen.push(options)
      return 'backup'
    })
    const { write, outcomes } = makeWrite()

    await pushScmBranch(t, repo, branch(), write, choose, 'failed')

    expect(chosen).toHaveLength(1)
    expect(chosen[0]?.title).toBe('Publish Branch')
    expect(chosen[0]?.choice.options).toEqual(['origin', 'backup'])
    expect(client.pushRuntimeGitRef).toHaveBeenCalledTimes(1)
    expect(client.pushRuntimeGitRef).toHaveBeenCalledWith(
      context,
      'backup',
      { kind: 'branch', name: 'topic' },
      { setUpstream: true }
    )
    expect(outcomes[0]?.success).toBe('Pushed topic to backup.')
  })

  it('pushes nothing when the multi-remote picker is dismissed', async () => {
    client.listRuntimeGitBranches.mockResolvedValue({
      current: 'main',
      branches: ['main', 'topic'],
      upstreams: {}
    })
    client.listRuntimeGitRemotes.mockResolvedValue([remote('origin'), remote('backup')])
    const choose = vi.fn(async (_options: ScmViewConfirmOptions) => null)
    const { write, outcomes } = makeWrite()

    await pushScmBranch(t, repo, branch(), write, choose, 'failed')

    expect(choose).toHaveBeenCalledTimes(1)
    expect(client.pushRuntimeGitRef).not.toHaveBeenCalled()
    expect(outcomes).toEqual([])
  })
})
