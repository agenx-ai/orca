import { describe, expect, it } from 'vitest'
import type { GitHistoryResult } from '../../../../../../../shared/git/history/git-history-types'
import { refCommitPagesState } from './use-ref-commit-pages'

function pages(id: string): GitHistoryResult {
  return {
    items: [{ id, parentIds: [], subject: id, message: id }],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50
  }
}

const OLD = 'up1\0head1'
const NEW = 'up2\0head1'

describe('refCommitPagesState', () => {
  it('clears the old range at once and shows the new one when its read succeeds', () => {
    const old = { range: OLD, result: pages('old') }
    expect(refCommitPagesState({ data: old, error: null, loading: true }, NEW)).toEqual({
      status: 'loading'
    })
    expect(
      refCommitPagesState(
        { data: { range: NEW, result: pages('new') }, error: null, loading: false },
        NEW
      )
    ).toEqual({ status: 'ready', result: pages('new'), loadingMore: false })
  })

  it('shows the error when the new range fails instead of the old pages', () => {
    const old = { range: OLD, result: pages('old') }
    expect(refCommitPagesState({ data: old, error: 'Failed', loading: false }, NEW)).toEqual({
      status: 'error',
      error: 'Failed'
    })
  })

  it('keeps the pages of the same range through a failed reread', () => {
    const same = { range: NEW, result: pages('new') }
    expect(refCommitPagesState({ data: same, error: 'Failed', loading: false }, NEW)).toEqual({
      status: 'ready',
      result: pages('new'),
      loadingMore: false
    })
  })
})
