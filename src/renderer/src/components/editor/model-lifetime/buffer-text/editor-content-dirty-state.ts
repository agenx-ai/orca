const TRAILING_WHITESPACE_CHAR_RE = /\s/

// Regex whitespace matches trimEnd’s character set; count it without allocating a trimmed copy.
function getTrimEndLength(value: string): number {
  let end = value.length
  while (end > 0 && TRAILING_WHITESPACE_CHAR_RE.test(value[end - 1])) {
    end -= 1
  }
  return end
}

function trailingLineEnding(value: string, end: number): '\r\n' | '\n' | null {
  return value.includes('\r\n', end) ? '\r\n' : value.includes('\n', end) ? '\n' : null
}

/** The one ending Monaco gives every break of a loaded text: CRLF when more than half are CR or CRLF. */
function loadedLineEnding(value: string): '\r\n' | '\n' | null {
  let breaks = 0
  let crBreaks = 0
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code === 13) {
      breaks += 1
      crBreaks += 1
      if (value.charCodeAt(index + 1) === 10) {
        index += 1
      }
    } else if (code === 10) {
      breaks += 1
    }
  }
  return breaks === 0 ? null : crBreaks > breaks / 2 ? '\r\n' : '\n'
}

/** Compare exactly except Markdown trailing whitespace; length checks and native prefix comparison avoid per-keystroke normalized document copies. */
export function isEditorContentUnchanged(
  content: string,
  original: string,
  ignoreTrailingWhitespace: boolean
): boolean {
  if (!ignoreTrailingWhitespace) {
    return content === original
  }
  const originalEnd = getTrimEndLength(original)
  if (
    getTrimEndLength(content) !== originalEnd ||
    !content.startsWith(originalEnd === original.length ? original : original.slice(0, originalEnd))
  ) {
    return false
  }
  // Monaco loads every break with one ending, so trailing breaks match that ending until the user
  // switches LF/CRLF, which on a one-line file only touches them and is still an edit.
  const contentEnding = trailingLineEnding(content, originalEnd)
  return contentEnding === null || contentEnding === (loadedLineEnding(original) ?? contentEnding)
}
