import {
  ReplacePattern,
  parseReplaceString
} from 'monaco-editor/esm/vs/editor/contrib/find/browser/replacePattern.js'
import { escapeRegex } from '../../../../../../shared/text/regex-escaping'
import type { SearchMatch } from '../../../../../../shared/file-search/code-search-types'

export type TextSearchOptions = {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  useRegex: boolean
}

export type TextReplaceOptions = { text: string; preserveCase: boolean }

/** 1-based line and UTF-16 column, like ripgrep results and Monaco positions. */
export type TextSearchMatch = {
  line: number
  column: number
  length: number
  offset: number
  groups: string[]
}

/** Mirrors VS Code's createRegExp (unicode); null for an empty query or an invalid pattern. */
export function buildTextSearchRegExp(options: TextSearchOptions, sticky = false): RegExp | null {
  if (!options.query) {
    return null
  }
  let source = options.useRegex ? options.query : escapeRegex(options.query)
  if (options.wholeWord) {
    if (!/\B/.test(source.at(0) ?? '')) {
      source = `\\b${source}`
    }
    if (!/\B/.test(source.at(-1) ?? '')) {
      source = `${source}\\b`
    }
  }
  try {
    return new RegExp(source, `${sticky ? 'y' : 'g'}u${options.caseSensitive ? '' : 'i'}`)
  } catch {
    return null
  }
}

/** Matches line by line, as ripgrep does without multiline mode; used for highlights and unsaved buffers. */
export function findTextSearchMatches(
  text: string,
  options: TextSearchOptions,
  maxMatches?: number
): TextSearchMatch[] {
  if (maxMatches !== undefined && maxMatches <= 0) {
    return []
  }
  const regex = buildTextSearchRegExp(options)
  if (!regex) {
    return []
  }
  const matches: TextSearchMatch[] = []
  let lineStart = 0
  let line = 1
  while (lineStart <= text.length) {
    const newline = text.indexOf('\n', lineStart)
    const lineEnd = newline === -1 ? text.length : newline
    const content = text.slice(lineStart, text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd)
    regex.lastIndex = 0
    for (let found = regex.exec(content); found; found = regex.exec(content)) {
      matches.push({
        line,
        column: found.index + 1,
        length: found[0].length,
        offset: lineStart + found.index,
        groups: Array.from(found, (group) => group ?? '')
      })
      if (maxMatches !== undefined && matches.length >= maxMatches) {
        return matches
      }
      if (found[0].length === 0) {
        regex.lastIndex += (content.codePointAt(found.index) ?? 0) > 0xffff ? 2 : 1
      }
    }
    if (newline === -1) {
      break
    }
    lineStart = newline + 1
    line += 1
  }
  return matches
}

export function buildReplacement(
  groups: string[],
  options: Pick<TextSearchOptions, 'useRegex'>,
  replace: TextReplaceOptions
): string {
  const pattern = options.useRegex
    ? parseReplaceString(replace.text)
    : ReplacePattern.fromStaticValue(replace.text)
  return pattern.buildReplaceString(groups, replace.preserveCase)
}

/**
 * The groups a result's replacement expands, from the text at the result's own range. Regex mode
 * re-matches there only to read capture groups and must land on exactly that range; null otherwise.
 */
export function searchMatchGroups(
  lineText: string,
  start: number,
  matched: string,
  options: TextSearchOptions
): string[] | null {
  if (!options.useRegex) {
    const same = options.caseSensitive
      ? matched === options.query
      : matched.toLowerCase() === options.query.toLowerCase()
    return same ? [matched] : null
  }
  // The range is ripgrep's, whose word boundaries are Unicode-aware; JS `\b` is not, so leave it out.
  const regex = buildTextSearchRegExp({ ...options, wholeWord: false }, true)
  if (!regex) {
    return null
  }
  regex.lastIndex = start
  const found = regex.exec(lineText)
  return found && found.index === start && found[0] === matched
    ? Array.from(found, (group) => group ?? '')
    : null
}

/** The replacement a result row previews, from the row's line text; null when it can't be derived there. */
export function replacementForSearchMatch(
  match: SearchMatch,
  options: TextSearchOptions,
  replace: TextReplaceOptions
): string | null {
  const start = (match.displayColumn ?? match.column) - 1
  const length = match.displayMatchLength ?? match.matchLength
  if (options.useRegex && length !== match.matchLength) {
    return null
  }
  const lineText = match.lineContent.replace(/\r$/, '')
  const visible = lineText.slice(start, start + length)
  // Literal rows preview from their own text; the replace itself checks the file again.
  const groups = options.useRegex ? searchMatchGroups(lineText, start, visible, options) : [visible]
  return groups ? buildReplacement(groups, options, replace) : null
}
