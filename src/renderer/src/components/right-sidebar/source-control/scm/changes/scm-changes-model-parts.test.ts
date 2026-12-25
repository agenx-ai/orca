import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import type { DropdownEntry } from '../../../../../../../shared/source-control/dropdown/source-control-dropdown-item-types'
import { scmChangesDropdownItems, scmChangesOperationState } from './scm-changes-model-parts'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fallback copy is all these tests read.
const t = ((_key: string, fallback: string) => fallback) as Translate
const idle = {
  rebaseReady: true,
  busy: false,
  unresolvedConflicts: 0,
  sequencerBlockedReason: null
}

describe('scmChangesOperationState', () => {
  it('lets the button continue a paused cherry-pick or revert', () => {
    for (const operation of ['cherry-pick', 'revert'] as const) {
      expect(scmChangesOperationState(operation, idle, t)).toEqual({
        label: 'Continue',
        title: 'Continue',
        disabled: false
      })
    }
  })

  it('holds a cherry-pick Continue behind conflicts, a busy repo or an older host', () => {
    expect(
      scmChangesOperationState('cherry-pick', { ...idle, unresolvedConflicts: 1 }, t)
    ).toMatchObject({ title: 'Resolve conflicts first', disabled: true })
    expect(scmChangesOperationState('revert', { ...idle, busy: true }, t)).toMatchObject({
      disabled: true
    })
    expect(
      scmChangesOperationState('revert', { ...idle, sequencerBlockedReason: 'Update Orca' }, t)
    ).toMatchObject({ title: 'Update Orca', disabled: true })
  })
})

describe('scmChangesDropdownItems', () => {
  it('adds Commit (Amend) after Commit & Sync only when the host supports amend and disables it when blocked', () => {
    const items: DropdownEntry[] = [
      { kind: 'commit', label: 'Commit', title: 'Commit', disabled: false },
      { kind: 'commit_sync', label: 'Commit & Sync', title: 'Commit & Sync', disabled: false },
      { kind: 'separator', id: 'before-fetch' },
      { kind: 'fetch', label: 'Fetch', title: 'Fetch', disabled: false }
    ]
    const state = {
      smartCommit: false,
      smartCommitTitle: '',
      hasMessage: true,
      busy: false,
      amendPending: false,
      amendSupported: true,
      amendBlocked: false,
      writeBlockedReason: null
    }
    const withAmend = scmChangesDropdownItems(items, state, t)
    expect(withAmend.map((entry) => (entry.kind === 'separator' ? entry.id : entry.kind))).toEqual([
      'commit',
      'commit_sync',
      'commit_amend',
      'before-fetch',
      'fetch'
    ])
    expect(withAmend.find((entry) => entry.kind === 'commit_amend')).toMatchObject({
      disabled: false,
      label: 'Amend'
    })
    expect(
      scmChangesDropdownItems(items, { ...state, amendBlocked: true }, t).find(
        (entry) => entry.kind === 'commit_amend'
      )
    ).toMatchObject({ disabled: true })
    expect(
      scmChangesDropdownItems(items, { ...state, amendSupported: false }, t).some(
        (entry) => entry.kind === 'commit_amend'
      )
    ).toBe(false)
    // A task folder member names its older host instead of losing the item.
    expect(
      scmChangesDropdownItems(
        items,
        { ...state, amendSupported: false, amendUpgradeReason: 'Update Orca' },
        t
      ).find((entry) => entry.kind === 'commit_amend')
    ).toMatchObject({ disabled: true, title: 'Update Orca' })
  })

  it('leaves Continue rebase to the button and keeps Abort rebase', () => {
    const items: DropdownEntry[] = [
      { kind: 'abort_rebase', label: 'Abort rebase', title: 'Abort', disabled: false },
      { kind: 'continue_rebase', label: 'Continue rebase', title: 'Continue', disabled: false },
      { kind: 'separator', id: 'before-fetch' },
      { kind: 'fetch', label: 'Fetch', title: 'Fetch', disabled: false }
    ]
    const state = {
      smartCommit: false,
      smartCommitTitle: '',
      hasMessage: false,
      busy: false,
      amendPending: false,
      amendSupported: false,
      amendBlocked: true,
      writeBlockedReason: null
    }
    expect(
      scmChangesDropdownItems(items, state, t).map((entry) =>
        entry.kind === 'separator' ? entry.id : entry.kind
      )
    ).toEqual(['abort_rebase', 'before-fetch', 'fetch'])
  })
})
