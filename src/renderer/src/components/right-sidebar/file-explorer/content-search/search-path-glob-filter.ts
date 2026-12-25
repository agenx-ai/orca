import { splitSearchGlobPatterns } from '../../../../../../shared/file-search/text-search-glob-patterns'

const REGEXP_META = /[\\^$.*+?()[\]{}|]/g

function escapeRegExpChar(ch: string): string {
  return ch.replace(REGEXP_META, '\\$&')
}

function parseBraceGroup(
  pattern: string,
  openIndex: number
): { closeIndex: number; alternatives: string[] } | null {
  const parts: string[] = []
  let partStart = openIndex + 1
  let depth = 0
  let inClass = false
  let classContentStart = -1
  let escaping = false
  for (let i = openIndex; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (escaping) {
      escaping = false
      continue
    }
    if (ch === '\\' && !inClass) {
      escaping = true
      continue
    }
    if (inClass) {
      if (ch === ']' && i > classContentStart) {
        inClass = false
      }
      continue
    }
    if (ch === '[') {
      inClass = true
      const next = pattern[i + 1]
      classContentStart = i + (next === '!' || next === '^' ? 2 : 1)
      continue
    }
    if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        if (parts.length === 0) {
          return null
        }
        parts.push(pattern.slice(partStart, i))
        return { closeIndex: i, alternatives: parts }
      }
    } else if (ch === ',' && depth === 1) {
      parts.push(pattern.slice(partStart, i))
      partStart = i + 1
    }
  }
  return null
}

function compileGlobFragment(pattern: string): string {
  let out = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '\\') {
      if (i + 1 < pattern.length) {
        out += escapeRegExpChar(pattern[i + 1])
        i += 1
      } else {
        out += '\\\\'
      }
      continue
    }
    if (ch === '*') {
      let end = i
      while (pattern[end] === '*') {
        end += 1
      }
      const isRecursiveDoubleStar =
        end - i === 2 &&
        (i === 0 || pattern[i - 1] === '/') &&
        (end === pattern.length || pattern[end] === '/')
      if (isRecursiveDoubleStar) {
        if (end < pattern.length) {
          if (i > 0 && pattern[i - 1] === '/') {
            out = `${out.slice(0, -1)}(?:/.*)?/`
          } else {
            out += '(?:.*/)?'
          }
          i = end
        } else {
          out += '.*'
          i = end - 1
        }
      } else {
        out += '[^/]*'
        i = end - 1
      }
      continue
    }
    if (ch === '?') {
      out += '[^/]'
      continue
    }
    if (ch === '[') {
      const next = pattern[i + 1]
      const negated = next === '!' || next === '^'
      const contentStart = i + (negated ? 2 : 1)
      let closeIndex = -1
      for (let j = contentStart; j < pattern.length; j += 1) {
        if (pattern[j] === ']' && j > contentStart) {
          closeIndex = j
          break
        }
      }
      if (closeIndex === -1) {
        out += '\\['
        continue
      }
      const rawClass = pattern.slice(contentStart, closeIndex).replace(/[\\[\]]/g, '\\$&')
      out += `[${negated ? '^' : ''}${rawClass}]`
      i = closeIndex
      continue
    }
    if (ch === '{') {
      const group = parseBraceGroup(pattern, i)
      if (group) {
        out += `(?:${group.alternatives.map(compileGlobFragment).join('|')})`
        i = group.closeIndex
        continue
      }
      out += '\\{'
      continue
    }
    out += escapeRegExpChar(ch)
  }
  return out
}

function compileGlobRegExp(body: string, flags: string): RegExp | null {
  try {
    return new RegExp(`^${body}$`, flags)
  } catch {
    return null
  }
}

type CompiledGlobRule = {
  negated: boolean
  onlyDir: boolean
  anchored: boolean
  regex: RegExp
}

function compileGlobRule(
  rawPattern: string,
  negated: boolean,
  caseInsensitive: boolean
): CompiledGlobRule | null {
  if (!rawPattern) {
    return null
  }
  const onlyDir = rawPattern.endsWith('/')
  const withoutTrailing = onlyDir ? rawPattern.slice(0, -1) : rawPattern
  if (!withoutTrailing) {
    return null
  }
  // Mirrors ripgrep (`ignore` crate): only a single leading `/` anchors to root; `./` is literal.
  const anchored = withoutTrailing.includes('/')
  const pattern =
    anchored && withoutTrailing.startsWith('/') ? withoutTrailing.slice(1) : withoutTrailing
  if (!pattern) {
    return null
  }
  const regex = compileGlobRegExp(compileGlobFragment(pattern), caseInsensitive ? 'i' : '')
  if (!regex) {
    return null
  }
  return { negated, onlyDir, anchored, regex }
}

function ruleMatchesPath(rule: CompiledGlobRule, fullPath: string, basename: string): boolean {
  return rule.regex.test(rule.anchored ? fullPath : basename)
}

function lastMatchingRule(
  rules: readonly CompiledGlobRule[],
  fullPath: string,
  basename: string,
  isDir: boolean
): CompiledGlobRule | null {
  for (let i = rules.length - 1; i >= 0; i -= 1) {
    const rule = rules[i]
    if (!isDir && rule.onlyDir) {
      continue
    }
    if (ruleMatchesPath(rule, fullPath, basename)) {
      return rule
    }
  }
  return null
}

/** Evaluates ripgrep-style include/exclude globs and `.git` exclusion against a workspace-relative path. */
export function matchesSearchPathFilters(
  relativePath: string,
  filters: {
    includePattern?: string
    excludePattern?: string
    caseInsensitive?: boolean
  }
): boolean {
  const normalized = relativePath.replace(/^\/+/, '')
  if (!normalized || normalized === '.git' || normalized.startsWith('.git/')) {
    return false
  }
  const caseInsensitive = filters.caseInsensitive === true
  const rules: CompiledGlobRule[] = []

  if (filters.includePattern?.trim()) {
    for (const pat of splitSearchGlobPatterns(filters.includePattern, 'rg')) {
      const negated = pat.startsWith('!')
      const rule = compileGlobRule(negated ? pat.slice(1) : pat, negated, caseInsensitive)
      if (rule) {
        rules.push(rule)
      }
    }
  }

  if (filters.excludePattern?.trim()) {
    for (const pat of splitSearchGlobPatterns(filters.excludePattern, 'rg')) {
      // Mirrors `buildRgArgs`, which passes `--glob !<pat>` for every exclude pattern.
      const rule = compileGlobRule(pat, true, caseInsensitive)
      if (rule) {
        rules.push(rule)
      }
    }
  }

  if (rules.length === 0) {
    return true
  }

  const segments = normalized.split('/')
  let dirPath = ''
  for (let i = 0; i < segments.length - 1; i += 1) {
    dirPath = i === 0 ? segments[0] : `${dirPath}/${segments[i]}`
    const dirRule = lastMatchingRule(rules, dirPath, segments[i], true)
    if (dirRule?.negated) {
      return false
    }
  }

  const fileRule = lastMatchingRule(rules, normalized, segments.at(-1) ?? '', false)
  if (fileRule) {
    return !fileRule.negated
  }
  return !rules.some((rule) => !rule.negated)
}
