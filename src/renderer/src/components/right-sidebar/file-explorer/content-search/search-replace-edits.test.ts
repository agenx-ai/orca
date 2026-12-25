import { describe, expect, it } from 'vitest'
import type { SearchMatch } from '../../../../../../shared/file-search/code-search-types'
import { lineAfterSearchReplace, planSearchReplaceEdits } from './search-replace-edits'
import type { TextSearchOptions } from './search-replace-text'

const literal: TextSearchOptions = {
  query: 'foo',
  caseSensitive: false,
  wholeWord: false,
  useRegex: false
}
const regex = (query: string, extra: Partial<TextSearchOptions> = {}): TextSearchOptions => ({
  ...literal,
  query,
  useRegex: true,
  ...extra
})
const to = (text: string, preserveCase = false) => ({ text, preserveCase })

/** A result as ripgrep reports it: UTF-16 column and length, the line without its BOM. */
function hit(line: number, column: number, matchLength: number, lineContent: string): SearchMatch {
  return { line, column, matchLength, lineContent }
}

describe('planSearchReplaceEdits', () => {
  it('replaces only the listed results at their ranges', () => {
    const plan = planSearchReplaceEdits('foo foo\nfoo', [hit(1, 5, 3, 'foo foo')], literal, to('x'))
    expect(plan.content).toBe('foo x\nfoo')
    expect(plan.skipped).toBe(0)
  })

  it('takes whole-word ranges from search, including non-ASCII words', () => {
    const text = 'é x é\n中文 y'
    const plan = planSearchReplaceEdits(
      text,
      [hit(1, 1, 1, 'é x é'), hit(1, 5, 1, 'é x é')],
      { ...literal, query: 'é', wholeWord: true },
      to('e')
    )
    expect(plan.content).toBe('e x e\n中文 y')
    const cjk = planSearchReplaceEdits(
      text,
      [hit(2, 1, 2, '中文 y')],
      regex('(中)文', { wholeWord: true }),
      to('[$1]')
    )
    expect(cjk.content).toBe('é x é\n[中] y')
  })

  it('reads `foo$` lines without their CR and leaves unlisted lines alone', () => {
    const text = 'foo\r\nfoo\r\nbar foo\n'
    const plan = planSearchReplaceEdits(
      text,
      [hit(1, 1, 3, 'foo\r'), hit(3, 5, 3, 'bar foo')],
      regex('foo$'),
      to('x')
    )
    expect(plan.content).toBe('x\r\nfoo\r\nbar x\n')
  })

  it('expands groups over whole astral characters', () => {
    const plan = planSearchReplaceEdits(
      'a😀b',
      [hit(1, 1, 1, 'a😀b'), hit(1, 2, 2, 'a😀b'), hit(1, 4, 1, 'a😀b')],
      regex('.'),
      to('<$0>')
    )
    expect(plan.content).toBe('<a><😀><b>')
    expect(plan.skipped).toBe(0)
  })

  it('applies BOM-less columns after a leading BOM and keeps the BOM', () => {
    const plan = planSearchReplaceEdits(
      '\uFEFFfoo bar\r\nx foo\r\n',
      [hit(1, 1, 3, 'foo bar\r'), hit(2, 3, 3, 'x foo\r')],
      literal,
      to('baz')
    )
    expect(plan.content).toBe('\uFEFFbaz bar\r\nx baz\r\n')
  })

  it('skips results whose text changed since the search', () => {
    const plan = planSearchReplaceEdits(
      'fob foo\nfoo',
      [hit(1, 1, 3, 'foo foo'), hit(2, 1, 3, 'foo')],
      literal,
      to('x')
    )
    expect(plan.content).toBe('fob foo\nx')
    expect(plan.skipped).toBe(1)
  })

  it('skips whole-word results whose neighbours became word characters since the search', () => {
    const word = { ...literal, query: 'cat', wholeWord: true }
    const plan = planSearchReplaceEdits(
      'abcat x\ncat_\né:cat\n😀cat',
      [
        hit(1, 3, 3, 'a cat x'),
        hit(2, 1, 3, 'cat y'),
        hit(3, 3, 3, 'é:cat'),
        hit(4, 3, 3, '😀cat')
      ],
      word,
      to('dog')
    )
    expect(plan.content).toBe('abcat x\ncat_\né:dog\n😀dog')
    expect(plan.skipped).toBe(2)
    const regexPlan = planSearchReplaceEdits(
      ':caté',
      [hit(1, 2, 3, ':cat é')],
      regex('c(a)t', { wholeWord: true }),
      to('$1')
    )
    expect(regexPlan.skipped).toBe(1)
  })

  it('refuses a range the regex does not match exactly there', () => {
    const plan = planSearchReplaceEdits('foo bar', [hit(1, 1, 7, 'foo bar')], regex('fo+'), to('x'))
    expect(plan.edits).toHaveLength(0)
    expect(plan.skipped).toBe(1)
  })

  it('checks the shown part of a truncated result line', () => {
    const long = `${'a'.repeat(600)}foo`
    const truncated: SearchMatch = {
      line: 1,
      column: 601,
      matchLength: 3,
      lineContent: `…${'a'.repeat(250)}foo`,
      displayColumn: 252,
      displayMatchLength: 3
    }
    expect(planSearchReplaceEdits(long, [truncated], literal, to('x')).content).toBe(
      `${'a'.repeat(600)}x`
    )
  })

  it("writes inserted line breaks in the file's line ending", () => {
    const plan = planSearchReplaceEdits(
      'a foo\r\nb\r\n',
      [hit(1, 3, 3, 'a foo\r')],
      regex('foo'),
      to('x\\ny')
    )
    expect(plan.content).toBe('a x\r\ny\r\nb\r\n')
    const lf = planSearchReplaceEdits(
      'a foo\nb',
      [hit(1, 3, 3, 'a foo')],
      regex('foo'),
      to('x\\ny')
    )
    expect(lf.content).toBe('a x\ny\nb')
  })

  it('deletes matches when replacing with nothing', () => {
    const plan = planSearchReplaceEdits('a foo b', [hit(1, 3, 3, 'a foo b')], literal, to(''))
    expect(plan.content).toBe('a  b')
  })

  it('reports a pattern JS cannot compile', () => {
    const plan = planSearchReplaceEdits('a(b', [hit(1, 2, 1, 'a(b')], regex('\\('), to('x'))
    expect(plan.content).toBe('axb')
    const invalid = planSearchReplaceEdits(
      'ab',
      [hit(1, 1, 1, 'ab')],
      regex('(?<n>a)\\k<m>'),
      to('x')
    )
    expect(invalid.invalidPattern).toBe(true)
    expect(invalid.edits).toHaveLength(0)
  })

  // Known difference: VS Code cases the pattern before expanding groups and gives 'XOO bar'.
  it('ignores preserve case once the replace pattern references capture groups', () => {
    const plan = planSearchReplaceEdits(
      'FOO bar',
      [hit(1, 1, 3, 'FOO bar')],
      regex('f(o+)'),
      to('x$1', true)
    )
    expect(plan.content).toBe('xOO bar')
  })

  it('writes uppercase and lowercase preserve-case replacements to the file content', () => {
    const upper = planSearchReplaceEdits(
      'FOO bar\nfoo bar\nFoo bar',
      [hit(1, 1, 3, 'FOO bar'), hit(2, 1, 3, 'foo bar')],
      literal,
      to('baz', true)
    )
    expect(upper.content).toBe('BAZ bar\nbaz bar\nFoo bar')
    expect(upper.skipped).toBe(0)

    const lower = planSearchReplaceEdits(
      'foo BAR\nfoo bar',
      [hit(1, 5, 3, 'foo BAR'), hit(2, 5, 3, 'foo bar')],
      { ...literal, query: 'bar', caseSensitive: false },
      to('qux', true)
    )
    expect(lower.content).toBe('foo QUX\nfoo qux')
  })
})

describe('lineAfterSearchReplace', () => {
  it('shifts by line breaks inserted above the line', () => {
    const plan = planSearchReplaceEdits(
      'foo\nbar\nfoo',
      [hit(1, 1, 3, 'foo'), hit(3, 1, 3, 'foo')],
      regex('foo'),
      to('a\\nb')
    )
    expect(lineAfterSearchReplace(plan.edits, 3)).toBe(4)
    expect(lineAfterSearchReplace(plan.edits, 1)).toBe(1)
  })
})
