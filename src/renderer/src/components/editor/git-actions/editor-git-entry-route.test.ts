import { describe, expect, it } from 'vitest'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { findDiffTabScmRepo } from './editor-git-entry-route'

function repo(executionHostId: ExecutionHostId) {
  return { worktreeId: 'wt', worktreePath: '/repo', executionHostId }
}
const local = repo('local')
const ssh = repo('ssh:box')

describe('findDiffTabScmRepo', () => {
  it('picks the copy on the tab host among same-id copies', () => {
    expect(findDiffTabScmRepo([local, ssh], 'wt', '/repo', 'ssh:box')).toBe(ssh)
    expect(findDiffTabScmRepo([local, ssh], 'wt', '/repo', 'local')).toBe(local)
  })

  it('matches no repo listed only on another host', () => {
    expect(findDiffTabScmRepo([local], 'wt', '/repo', 'ssh:box')).toBeUndefined()
  })

  it('with the host unknown, accepts only a single candidate', () => {
    expect(findDiffTabScmRepo([ssh], 'wt', '/repo', null)).toBe(ssh)
    expect(findDiffTabScmRepo([local, ssh], 'wt', '/repo', null)).toBeUndefined()
  })
})
