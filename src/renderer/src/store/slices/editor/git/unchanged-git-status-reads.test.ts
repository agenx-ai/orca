import { afterEach, expect, it } from 'vitest'
import type { GitStatusResult } from '../../../../../../shared/git/status/git-status-types'
import { createEditorStore } from '../editor-slice-test-harness'
import {
  subscribeUnchangedGitStatusReads,
  type GitStatusReadHost
} from './unchanged-git-status-reads'

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop()
  }
})

function staged(added: number): GitStatusResult {
  return {
    entries: [{ path: 'a.ts', status: 'modified', area: 'staged', added, removed: 1 }],
    conflictOperation: 'unknown',
    head: 'a'.repeat(40)
  }
}

const HOST: GitStatusReadHost = { target: { kind: 'local' }, connectionId: 'ssh-1' }

it('reports a host read that kept the stored entries and HEAD, and not one that changed them', () => {
  const store = createEditorStore()
  const reads: [string, GitStatusReadHost][] = []
  stops.push(subscribeUnchangedGitStatusReads((worktreeId, host) => reads.push([worktreeId, host])))

  store.getState().setGitStatus('wt-1', staged(2), HOST)
  expect(reads).toEqual([])
  store.getState().setGitStatus('wt-1', staged(2), HOST)
  expect(reads).toEqual([['wt-1', { target: { kind: 'local' }, connectionId: 'ssh-1' }]])
  // A write without the read's host names no host to reload for.
  store.getState().setGitStatus('wt-1', staged(2))
  store.getState().setGitStatus('wt-1', staged(3), HOST)
  store.getState().setGitStatus('wt-1', { ...staged(3), head: 'b'.repeat(40) }, HOST)
  expect(reads).toHaveLength(1)
})
