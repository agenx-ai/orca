import { describe, expect, it } from 'vitest'
import { setRendererUiLanguage, translate } from '@/i18n/i18n'
import {
  formatGitCommitMessage,
  formatGitCommitStats,
  formatGitCommitTime
} from './git-commit-hover-format'

describe('commit hover formatting', () => {
  it('preserves Markdown formatting and newlines while neutralizing HTML and image syntax', () => {
    expect(
      formatGitCommitMessage(
        ' Changes :sparkles:\r\nSecond **line** with `<literal>` and [a link](https://example.test).\r\n\r\n- list\r\n\r\n<b>A & B</b>\r\n\r\n![photo](test.png)\r\n'
      )
    ).toBe(
      'Changes ✨\nSecond **line** with `<literal>` and [a link](https://example.test).\n\n- list\n\n&lt;b&gt;A & B&lt;/b&gt;\n\n&#33;&#91;photo](test.png)'
    )
  })

  it('localizes author time and includes committer age only when the relative values differ', async () => {
    await setRendererUiLanguage('zh')
    const timestamp = Date.UTC(2026, 7, 10, 9)
    const base = {
      timestamp,
      now: Date.UTC(2026, 8, 10, 10),
      locale: 'zh-CN',
      timeZone: 'UTC',
      t: translate
    }
    expect(formatGitCommitTime({ ...base, committerTimestamp: timestamp + 3_600_000 })).toEqual({
      relative: '上个月',
      absolute: '2026年8月10日 09:00'
    })
    expect(formatGitCommitTime({ ...base, committerTimestamp: Date.UTC(2026, 8, 9, 10) })).toEqual({
      relative: '上个月',
      absolute: '2026年8月10日 09:00, 提交于 昨天'
    })
    expect(formatGitCommitTime(base).absolute).toBe('2026年8月10日 09:00')
  })

  it('counts binary, renamed and copied files and excludes absent file categories from the text', async () => {
    await setRendererUiLanguage('en')
    expect(
      formatGitCommitStats(
        [
          { path: 'added', status: 'added', added: 4, removed: 0 },
          { path: 'renamed', oldPath: 'before', status: 'renamed', added: 3, removed: 1 },
          { path: 'copied', oldPath: 'source', status: 'copied', added: 0, removed: 0 },
          { path: 'binary', status: 'modified' }
        ],
        translate
      )
    ).toEqual({
      added: 1,
      modified: 3,
      deleted: 0,
      files: '1 file added, 3 files changed',
      insertions: '7 additions',
      deletions: '1 deletion'
    })
    expect(formatGitCommitStats([], translate)).toEqual({
      added: 0,
      modified: 0,
      deleted: 0,
      files: 'No files changed',
      insertions: '0 additions',
      deletions: '0 deletions'
    })
  })
})
