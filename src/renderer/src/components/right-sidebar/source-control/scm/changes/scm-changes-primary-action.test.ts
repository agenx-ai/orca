import { describe, expect, it } from 'vitest'
import type { PrimaryAction } from '../../review/source-control-primary-action-types'
import {
  resolveScmChangesPrimaryAction,
  type ScmChangesPrimaryCopy,
  type ScmChangesPrimaryInputs
} from './scm-changes-primary-action'

const copy: ScmChangesPrimaryCopy = {
  commit: 'Commit',
  commitAmend: 'Commit (Amend)',
  enterMessage: 'Enter a message',
  stageAllAndCommit: 'Stage all and commit',
  nothingToCommit: 'Nothing to commit',
  noRemote: 'No remote is configured for this repository.',
  syncChanges: (behind, ahead) => `Sync ${behind}↓ ${ahead}↑`,
  syncTitle: 'Sync'
}
const inputs: ScmChangesPrimaryInputs = {
  hasMessage: true,
  amendPending: false,
  amendBlocked: false,
  upstream: { hasUpstream: true, ahead: 1, behind: 2 },
  syncAction: 'sync',
  publishBlocked: false,
  operation: null,
  writeBlockedReason: null
}
const action = (kind: PrimaryAction['kind'], disabled = false): PrimaryAction => ({
  kind,
  label: kind,
  title: kind,
  disabled
})

describe('resolveScmChangesPrimaryAction', () => {
  it('commits after staging everything when nothing is staged', () => {
    expect(resolveScmChangesPrimaryAction(action('stage'), inputs, copy)).toMatchObject({
      kind: 'commit',
      stageAll: true,
      disabled: false
    })
    expect(
      resolveScmChangesPrimaryAction(action('stage'), { ...inputs, hasMessage: false }, copy)
    ).toMatchObject({ kind: 'commit', disabled: true })
  })

  it('publishes only a publishable branch and turns pull or push into Sync Changes', () => {
    const publishable = { ...inputs, syncAction: 'publish' as const }
    expect(resolveScmChangesPrimaryAction(action('publish'), publishable, copy).kind).toBe(
      'publish'
    )
    expect(resolveScmChangesPrimaryAction(action('publish'), inputs, copy)).toMatchObject({
      kind: 'commit',
      disabled: true,
      title: 'Nothing to commit'
    })
    expect(resolveScmChangesPrimaryAction(action('push'), inputs, copy)).toMatchObject({
      kind: 'sync',
      label: 'Sync 2↓ 1↑'
    })
    const force = { ...inputs, syncAction: 'force_push' as const }
    expect(resolveScmChangesPrimaryAction(action('push'), force, copy).kind).toBe('push')
  })

  it('keeps Publish while the remote list is pending and disables it only without a remote', () => {
    // Status bar: pending/unreadable remote lists still yield `publish`.
    expect(
      resolveScmChangesPrimaryAction(action('publish'), { ...inputs, syncAction: 'publish' }, copy)
    ).toMatchObject({ kind: 'publish', disabled: false })

    expect(
      resolveScmChangesPrimaryAction(
        action('publish'),
        { ...inputs, syncAction: 'publish', publishBlocked: true },
        copy
      )
    ).toMatchObject({ kind: 'publish', disabled: true, title: copy.noRemote })
  })

  it('lets a paused merge or rebase own the button', () => {
    const operation = { label: 'Continue', title: 'Continue the rebase', disabled: false }
    expect(
      resolveScmChangesPrimaryAction(action('commit'), { ...inputs, operation }, copy)
    ).toMatchObject({ continueOperation: true, label: 'Continue' })
  })

  it('offers amend and holds every action while the host is away', () => {
    expect(
      resolveScmChangesPrimaryAction(action('commit'), { ...inputs, amendPending: true }, copy)
    ).toMatchObject({ amend: true, label: 'Commit (Amend)' })
    expect(
      resolveScmChangesPrimaryAction(
        action('commit'),
        { ...inputs, writeBlockedReason: 'Disconnected' },
        copy
      )
    ).toMatchObject({ disabled: true, title: 'Disconnected' })
  })
})
