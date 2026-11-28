import { parsePatch } from 'diff'
import { parseGitBlameIncremental } from '../../../../shared/git/blame/git-blame-incremental-parser'
import type {
  GitCommitLineDiffInput,
  GitCommitLineDiffResult
} from '../../../../shared/git/blame/git-blame-types'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import {
  gitReadOptionsForWorktree,
  type GitRuntimeOptions
} from '../../command-runner/git-runtime-options'
import { literalPathspec } from '../git-pathspec'
import { runBlame } from './git-blame-read'

export async function getCommitLineDiff(
  worktreePath: string,
  { oid, path, originalLine }: GitCommitLineDiffInput,
  options: GitRuntimeOptions = {}
): Promise<GitCommitLineDiffResult> {
  // Blame knows which parent/path supplied the file, even across a rename or merge.
  const readOptions = { ...options, admissionTier: 'background' as const }
  const blame = await runBlame(worktreePath, path, oid, readOptions, originalLine)
  if (!blame || blame === 'too-large') {
    return null
  }
  const { commits, origins } = parseGitBlameIncremental(blame.stdout)
  if (commits[0]?.oid !== oid.toLowerCase() || !origins[0]) {
    return null
  }
  const { originalPath, previous } = origins[0]
  const execution = gitReadOptionsForWorktree(worktreePath, readOptions)
  if (!previous && (await missingParent(oid, execution))) {
    return null
  }
  const revisions = previous
    ? [`${previous.oid}:${previous.path}`, `${oid}:${originalPath}`, '--']
    : [
        (
          await gitExecFileAsync(['hash-object', '-t', 'tree', '--stdin'], {
            ...execution,
            stdin: ''
          })
        ).stdout.trim(),
        oid,
        '--',
        literalPathspec(originalPath, worktreePath, options)
      ]
  const { stdout } = await gitExecFileAsync(
    [
      'diff',
      '-U0',
      '--inter-hunk-context=0',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--output-indicator-new=+',
      '--output-indicator-old=-',
      ...revisions
    ],
    execution
  )
  for (const patch of parsePatch(stdout)) {
    for (const hunk of patch.hunks) {
      const offset = originalLine - hunk.newStart
      if (offset < 0 || offset >= hunk.newLines) {
        continue
      }
      const oldLines = hunk.lines.filter((line) => line.startsWith('-'))
      const newLines = hunk.lines.filter((line) => line.startsWith('+'))
      const next = newLines[offset]
      if (next !== undefined) {
        return {
          previousOid: previous?.oid ?? null,
          oldLine: oldLines[offset]?.slice(1).replace(/\r$/, '') ?? null,
          newLine: next.slice(1).replace(/\r$/, '')
        }
      }
    }
  }
  return null
}

async function missingParent(
  oid: string,
  execution: ReturnType<typeof gitReadOptionsForWorktree>
): Promise<boolean> {
  // The commit object retains its parent IDs even if rev-list stops at a shallow boundary.
  const { stdout } = await gitExecFileAsync(['cat-file', 'commit', oid], execution)
  const headers = stdout.split('\n\n', 1)[0]
  const parents = headers.split('\n').filter((line) => line.startsWith('parent '))
  if (parents.length === 0) {
    return false
  }
  try {
    const effective = (
      await gitExecFileAsync(['rev-list', '--parents', '-n', '1', oid], execution)
    ).stdout
      .trim()
      .split(' ')
    return effective.length !== parents.length + 1
  } catch {
    return true
  }
}
