import { describe, expect, it } from 'vitest'
import {
  GIT_BLAME_HOVER_COMMANDS,
  escapeMarkdownText,
  gitBlameCommandUri,
  gitBlameDetailsMarkdown,
  gitBlameLineDiffMarkdown,
  gitBlameMessageMarkdown,
  parseGitBlameCommandArgs
} from './git-blame-hover-markdown'

const OID = '5918b95aa1b2c3d4e5f60718293a4b5c6d7e8f90'

function commandArgs(uri: string): unknown {
  const [, query] = uri.split('?')
  return JSON.parse(decodeURIComponent(query))
}

describe('git blame hover command links', () => {
  it('encodes the entry as a JSON argument list', () => {
    const uri = gitBlameCommandUri(GIT_BLAME_HOVER_COMMANDS.copySha, { entry: 'a1' })
    expect(uri.startsWith('command:orca.gitBlame.copySha?')).toBe(true)
    expect(uri).not.toMatch(/[\s"[\]{}]/)
    expect(commandArgs(uri)).toEqual([{ entry: 'a1' }])
  })

  it('accepts only an entry key and the previous revision', () => {
    expect(parseGitBlameCommandArgs({ entry: 'a1' })).toEqual({ entry: 'a1' })
    expect(parseGitBlameCommandArgs({ entry: 'a1', revision: 'previous' })).toEqual({
      entry: 'a1',
      revision: 'previous'
    })
    expect(parseGitBlameCommandArgs({ entry: 'a1', revision: 'HEAD' })).toBeNull()
    expect(parseGitBlameCommandArgs({ entry: '../x' })).toBeNull()
    expect(parseGitBlameCommandArgs({ entry: 1 })).toBeNull()
    expect(parseGitBlameCommandArgs(['a1'])).toBeNull()
    expect(parseGitBlameCommandArgs(null)).toBeNull()
  })
})

describe('gitBlameMessageMarkdown', () => {
  it('keeps every message newline as a hard break outside fenced code', () => {
    expect(gitBlameMessageMarkdown('subject\n\nfirst\nsecond\n```\ncode\n```\nafter')).toBe(
      'subject  \n\nfirst  \nsecond  \n```\ncode\n```\nafter'
    )
  })
})

describe('gitBlameDetailsMarkdown', () => {
  const base = {
    entry: 'k',
    author: 'Ada [x](command:orca.gitBlame.copySha) <b>',
    avatarSrc: null,
    time: { relative: '3 months ago', absolute: 'August 13, 2026' },
    message: 'feat: subject\n\n[run](command:orca.gitBlame.openRemote)'
  }

  it('escapes the author and leaves the message untrusted', () => {
    const [header, message, actions] = gitBlameDetailsMarkdown({
      ...base,
      oid: OID,
      actions: { showCommit: true, openChanges: true, openRemote: true }
    })
    expect(header.value).toContain('Ada \\[x\\]\\(command\\:orca\\.gitBlame\\.copySha\\) \\<b\\>')
    expect(message.isTrusted).toBeUndefined()
    expect(actions.isTrusted).toEqual({
      enabledCommands: [
        'orca.gitBlame.showCommit',
        'orca.gitBlame.copySha',
        'orca.gitBlame.openChanges',
        'orca.gitBlame.openBlamePriorToChange',
        'orca.gitBlame.openRemote'
      ]
    })
  })

  it('lists commit actions in GitLens order with the graph group after a separator', () => {
    const [, , actions] = gitBlameDetailsMarkdown({
      ...base,
      oid: OID,
      actions: { showCommit: true, openChanges: true, openRemote: true, blamePrior: {} }
    })
    const commands = [...actions.value.matchAll(/command:([\w.]+)\?/g)].map((match) => match[1])
    expect(commands).toEqual([
      'orca.gitBlame.showCommit',
      'orca.gitBlame.copySha',
      'orca.gitBlame.openChanges',
      'orca.gitBlame.openBlamePriorToChange',
      'orca.gitBlame.showCommit',
      'orca.gitBlame.openRemote'
    ])
    expect(actions.value).toContain('5918b95')
    expect(actions.value.indexOf('|')).toBeGreaterThan(actions.value.indexOf('openChanges'))
  })

  it('shows an unavailable blame prior as plain text whose tooltip gives the reason', () => {
    const [, , actions] = gitBlameDetailsMarkdown({
      ...base,
      oid: OID,
      actions: {
        showCommit: false,
        openChanges: true,
        openRemote: false,
        blamePrior: { disabledReason: 'No "parent" <here>' }
      }
    })
    expect(actions.value).not.toContain('command:orca.gitBlame.openBlamePriorToChange')
    expect(actions.value).toContain('codicon-versions')
    expect(actions.value).toContain('No &#34;parent&#34; &#60;here&#62;')
  })

  it('offers only opening changes for an uncommitted line', () => {
    const [, , actions] = gitBlameDetailsMarkdown({
      ...base,
      oid: null,
      actions: { showCommit: false, openChanges: true, openRemote: false }
    })
    const commands = [...actions.value.matchAll(/command:([\w.]+)\?/g)].map((match) => match[1])
    expect(commands).toEqual(['orca.gitBlame.openChanges'])
    expect(actions.value).not.toContain('|')
  })
})

describe('gitBlameLineDiffMarkdown', () => {
  const base = { entry: 'k', oid: OID, canShowCommit: true, canOpenChanges: true }

  it('shows the trimmed old and new line and links both revisions', () => {
    const { value } = gitBlameLineDiffMarkdown({
      ...base,
      previousOid: 'abcdef0123456789abcdef0123456789abcdef01',
      oldLine: '    return a`b ',
      newLine: '\tend := lineEnd(source)  '
    })
    expect(value).toContain('``-return a`b``')
    expect(value).toContain('`+end := lineEnd(source)`')
    expect(value).toContain('abcdef0')
    expect(value.indexOf('-return')).toBeLessThan(value.indexOf('+end'))
    expect(commandArgs(value.match(/\((command:[^ )]+)/)![1])).toEqual([
      { entry: 'k', revision: 'previous' }
    ])
  })

  it('shows only the added line when the line is new', () => {
    const { value } = gitBlameLineDiffMarkdown({
      ...base,
      previousOid: null,
      oldLine: null,
      newLine: 'added'
    })
    expect(value).toContain('`+added`')
    expect(value).not.toContain('`-')
  })
})

describe('escapeMarkdownText', () => {
  it('keeps link, HTML, and emphasis syntax literal', () => {
    expect(escapeMarkdownText('a*b_[c](d)<e>&f')).toBe('a\\*b\\_\\[c\\]\\(d\\)\\<e\\>\\&f')
  })
})
