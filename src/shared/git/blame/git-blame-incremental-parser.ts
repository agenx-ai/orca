import type { GitBlameCommit, GitBlameRangeOrigin } from './git-blame-types'

const RECORD_HEADER = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+) (\d+) (\d+)$/

type ParsedBlame = { commits: GitBlameCommit[]; ranges: number[]; origins: GitBlameRangeOrigin[] }

// core.quotePath=false leaves UTF-8 intact; Git still C-quotes control characters and quotes.
function decodePath(path: string): string {
  if (!path.startsWith('"')) {
    return path
  }
  return path.slice(1, -1).replace(/\\([abfnrtv"\\]|[0-7]{3})/g, (_match, escape: string) => {
    const controls: Record<string, string> = {
      a: '\x07',
      b: '\b',
      f: '\f',
      n: '\n',
      r: '\r',
      t: '\t',
      v: '\v',
      '"': '"',
      '\\': '\\'
    }
    return controls[escape] ?? String.fromCharCode(Number.parseInt(escape, 8))
  })
}

/** Parse `git blame --incremental`; commit headers appear only on a commit's first record. */
export function parseGitBlameIncremental(output: string): ParsedBlame {
  const commits: GitBlameCommit[] = []
  const commitIndexByOid = new Map<string, number>()
  const records: { range: [number, number, number]; origin: GitBlameRangeOrigin }[] = []
  let current: GitBlameCommit | undefined
  let originalStartLine = 0
  let previous: GitBlameRangeOrigin['previous']
  let currentStart = 0
  let currentCount = 0

  for (const line of output.split('\n')) {
    if (!current) {
      const header = RECORD_HEADER.exec(line)
      if (!header) {
        continue
      }
      const oid = header[1]
      const index = commitIndexByOid.get(oid)
      current =
        index === undefined
          ? { oid, author: '', authorEmail: '', authorTime: 0, summary: '' }
          : commits[index]
      if (index === undefined) {
        commitIndexByOid.set(oid, commits.length)
        commits.push(current)
      }
      originalStartLine = Number(header[2])
      currentStart = Number(header[3])
      currentCount = Number(header[4])
      previous = undefined
      continue
    }
    const space = line.indexOf(' ')
    const key = space === -1 ? line : line.slice(0, space)
    const value = space === -1 ? '' : line.slice(space + 1)
    if (key === 'author') {
      current.author = value
    } else if (key === 'author-mail') {
      current.authorEmail = value.replace(/^<|>$/g, '')
    } else if (key === 'author-time') {
      current.authorTime = Number(value) * 1000
    } else if (key === 'summary') {
      current.summary = value
    } else if (key === 'previous') {
      const separator = value.indexOf(' ')
      previous = { oid: value.slice(0, separator), path: decodePath(value.slice(separator + 1)) }
    } else if (key === 'filename') {
      records.push({
        range: [currentStart, currentCount, commitIndexByOid.get(current.oid)!],
        origin: {
          originalStartLine,
          originalPath: decodePath(value),
          ...(previous ? { previous } : {})
        }
      })
      current = undefined
    }
  }

  records.sort((a, b) => a.range[0] - b.range[0])
  return {
    commits,
    ranges: records.flatMap((record) => record.range),
    origins: records.map((record) => record.origin)
  }
}
