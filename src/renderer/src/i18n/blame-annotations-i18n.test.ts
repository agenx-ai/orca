import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { formatFileBlameAnnotation } from '@/components/editor/blame/git-file-blame-format'
import {
  formatInlineBlame,
  isBlameCurrentUser,
  workingLineSubject
} from '@/components/editor/blame/git-inline-blame-format'
import { gitBlameDetailsMarkdown } from '@/components/editor/blame/git-blame-hover-markdown'
import type { LineBlame } from '@/components/editor/blame/git-blame-line-store'
import type { GitUserIdentity } from '../../../shared/git/git-user-identity'

const NOW = Date.UTC(2026, 11, 1, 12)
const DAY = 86_400_000
const OID = 'a'.repeat(40)

const USER: GitUserIdentity = { name: 'Ada', email: 'ada@example.com' }

function commitLine(author: string, authorEmail: string): Extract<LineBlame, { kind: 'commit' }> {
  return {
    kind: 'commit',
    commit: {
      oid: OID,
      author,
      authorEmail,
      authorTime: NOW - 3 * DAY,
      summary: 'Fix it'
    }
  }
}

function plainFileBlame(line: LineBlame, conflicted = false): string {
  return formatFileBlameAnnotation(line, USER, conflicted, NOW - 5 * 60_000, NOW)
    .replaceAll('\u00a0', ' ')
    .trim()
}

afterEach(async () => {
  await setRendererUiLanguage('en')
})

describe('localized blame annotations, author hover and prior-blame action copy', () => {
  it('switches inline and whole-file blame current author, uncommitted lines, and copy between English and Chinese', async () => {
    const own = commitLine('Ada', 'ada@example.com')
    const other = commitLine('Grace', 'grace@example.com')
    const uncommitted: LineBlame = { kind: 'uncommitted' }

    await setRendererUiLanguage('en')
    expect(isBlameCurrentUser(own.commit, USER)).toBe(true)
    expect(formatInlineBlame(own, USER, 'uncommitted', NOW - 5 * 60_000, NOW)).toBe(
      'You, 3 days ago • Fix it …'
    )
    expect(formatInlineBlame(other, USER, 'uncommitted', undefined, NOW)).toBe(
      'Grace, 3 days ago • Fix it …'
    )
    expect(formatInlineBlame(uncommitted, USER, 'uncommitted', NOW - 5 * 60_000, NOW)).toBe(
      'You, 5 minutes ago • Uncommitted changes'
    )
    expect(formatInlineBlame(uncommitted, USER, 'staged', undefined, NOW)).toBe(
      'You, now • Staged changes'
    )
    expect(formatInlineBlame(uncommitted, USER, 'conflict', undefined, NOW)).toBe(
      'You, now • Merge changes'
    )
    expect(workingLineSubject('uncommitted')).toBe('Uncommitted changes')
    expect(workingLineSubject('staged')).toBe('Staged changes')
    expect(workingLineSubject('conflict')).toBe('Merge changes')
    expect(plainFileBlame(own)).toContain('You')
    expect(plainFileBlame(own)).toContain('3 days ago')
    expect(plainFileBlame(uncommitted)).toContain('Uncommitted changes')
    expect(plainFileBlame(uncommitted)).toContain('5 minutes ago')
    expect(plainFileBlame(uncommitted, true)).toContain('Merge changes')

    await setRendererUiLanguage('zh')
    expect(formatInlineBlame(own, USER, 'uncommitted', NOW - 5 * 60_000, NOW)).toBe(
      '你, 3天前 • Fix it …'
    )
    expect(formatInlineBlame(other, USER, 'uncommitted', undefined, NOW)).toBe(
      'Grace, 3天前 • Fix it …'
    )
    expect(formatInlineBlame(uncommitted, USER, 'uncommitted', NOW - 5 * 60_000, NOW)).toBe(
      '你, 5分钟前 • 未提交的更改'
    )
    expect(formatInlineBlame(uncommitted, USER, 'staged', undefined, NOW)).toBe(
      '你, 现在 • 已暂存的更改'
    )
    expect(formatInlineBlame(uncommitted, USER, 'conflict', undefined, NOW)).toBe(
      '你, 现在 • 合并更改'
    )
    expect(workingLineSubject('uncommitted')).toBe('未提交的更改')
    expect(workingLineSubject('staged')).toBe('已暂存的更改')
    expect(workingLineSubject('conflict')).toBe('合并更改')
    expect(plainFileBlame(own)).toContain('你')
    expect(plainFileBlame(own)).toContain('3天前')
    expect(plainFileBlame(uncommitted)).toContain('未提交的更改')
    expect(plainFileBlame(uncommitted)).toContain('5分钟前')
    expect(plainFileBlame(uncommitted, true)).toContain('合并更改')
  })

  it('switches author hover actions, current author, uncommitted line text, and prior-blame disabled tooltip between English and Chinese', async () => {
    const base = {
      entry: 'k',
      author: 'You',
      avatarSrc: null,
      time: { relative: '3 days ago', absolute: 'November 28, 2026' },
      message: 'Fix it',
      oid: OID
    }

    await setRendererUiLanguage('en')
    const [authorHeader, message, actions] = gitBlameDetailsMarkdown({
      ...base,
      actions: {
        showCommit: true,
        openChanges: true,
        openRemote: true,
        blamePrior: { disabledReason: 'This commit has no parent' }
      }
    })
    expect(authorHeader.value).toContain('**You**')
    expect(message.value).toBe('Fix it')
    expect(actions.value).toContain('Show Commit')
    expect(actions.value).toContain('Copy SHA')
    expect(actions.value).toContain('Open Changes with Previous Revision')
    expect(actions.value).toContain('Open in Git Graph')
    expect(actions.value).toContain('Open Commit on Remote')
    expect(actions.value).toContain('Open Blame Prior to this Change (This commit has no parent)')
    expect(actions.value).not.toContain('command:orca.gitBlame.openBlamePriorToChange')

    const [uncommittedHeader, uncommittedMessage, uncommittedActions] = gitBlameDetailsMarkdown({
      ...base,
      author: 'You',
      oid: null,
      message: workingLineSubject('uncommitted'),
      actions: { showCommit: false, openChanges: true, openRemote: false }
    })
    expect(uncommittedHeader.value).toContain('**You**')
    expect(uncommittedMessage.value).toBe('Uncommitted changes')
    expect(uncommittedActions.value).toContain('Open Changes')
    expect(uncommittedActions.value).not.toContain('Open Changes with Previous Revision')

    await setRendererUiLanguage('zh')
    const [zhHeader, zhMessage, zhActions] = gitBlameDetailsMarkdown({
      ...base,
      author: '你',
      actions: {
        showCommit: true,
        openChanges: true,
        openRemote: true,
        blamePrior: { disabledReason: '此提交没有父提交' }
      }
    })
    expect(zhHeader.value).toContain('**你**')
    expect(zhMessage.value).toBe('Fix it')
    expect(zhActions.value).toContain('显示提交')
    expect(zhActions.value).toContain('复制 SHA')
    expect(zhActions.value).toContain('打开与上一修订版本的更改比较')
    expect(zhActions.value).toContain('在 Git Graph 中打开')
    expect(zhActions.value).toContain('在远程上打开提交')
    expect(zhActions.value).toContain('打开此更改之前的追溯（此提交没有父提交）')
    expect(zhActions.value).not.toContain('command:orca.gitBlame.openBlamePriorToChange')

    const [zhUncommittedHeader, zhUncommittedMessage, zhUncommittedActions] =
      gitBlameDetailsMarkdown({
        ...base,
        author: '你',
        oid: null,
        message: workingLineSubject('uncommitted'),
        actions: { showCommit: false, openChanges: true, openRemote: false }
      })
    expect(zhUncommittedHeader.value).toContain('**你**')
    expect(zhUncommittedMessage.value).toBe('未提交的更改')
    expect(zhUncommittedActions.value).toContain('打开更改')
    expect(zhUncommittedActions.value).not.toContain('打开与上一修订版本的更改比较')
  })
})
