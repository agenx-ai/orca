import { lstat, readlink } from 'node:fs/promises'
import * as path from 'node:path'
import type {
  GitRefWorkingTreeChangeEntry,
  GitRefWorkingTreeChanges
} from '../../../../shared/git/diff/git-diff-compare-types'
import { parseGitChangeList } from '../../../../shared/git/diff/git-change-list'
import { resolveWorktreeHostPath } from '../../../../shared/git/metadata/git-metadata-path'
import {
  type GitRuntimeOptions,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'
import { MAX_GIT_SHOW_BYTES } from '../git-show-max-bytes'
import { readWorkingSubmoduleHead } from '../submodules/submodule-gitlink-oid'

type ReadOptions = ReturnType<typeof gitReadOptionsForWorktree> & { maxBuffer: number }
/** The ref's side of a path Git reports deleted: its tree mode and object id. */
type RefSide = { mode: string; oid: string }

/** `:<srcMode> <dstMode> <srcOid> <dstOid> D` records: the ref's side of each reported deletion. */
function readDeletedRefSides(stdout: string): Map<string, RefSide> {
  const sides = new Map<string, RefSide>()
  const fields = stdout.split('\0')
  for (let index = 0; index < fields.length && fields[index]?.startsWith(':');) {
    const match = /^:([0-7]{6}) [0-7]{6} ([0-9a-f]+) [0-9a-f]+ ([A-Z])/.exec(fields[index] ?? '')
    const paths = match?.[3] === 'R' || match?.[3] === 'C' ? 2 : 1
    if (match?.[3] === 'D' && fields[index + 1]) {
      sides.set(fields[index + 1]!, { mode: match[1]!, oid: match[2]! })
    }
    index += 1 + paths
  }
  return sides
}

async function hashBlob(readOptions: ReadOptions, content: string): Promise<string> {
  return (
    await gitExecFileAsync(['hash-object', '--no-filters', '--stdin'], {
      ...readOptions,
      stdin: content
    })
  ).stdout.trim()
}

/**
 * Whether a path Git reports deleted (absent from the index) still matches the ref on disk. Only these
 * candidates are checked: an ignored or `git rm --cached` file can still be on disk unchanged.
 */
async function diskMatchesRef(
  hostWorktreePath: string,
  candidates: Map<string, RefSide>,
  readOptions: ReadOptions,
  options: GitRuntimeOptions
): Promise<Map<string, 'missing' | 'same' | 'changed'>> {
  const states = new Map<string, 'missing' | 'same' | 'changed'>()
  const regularFiles: string[] = []
  for (const [filePath, side] of candidates) {
    const diskPath = path.join(hostWorktreePath, filePath)
    const stat = await lstat(diskPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        return null
      }
      throw error
    })
    if (!stat) {
      states.set(filePath, 'missing')
    } else if (side.mode === '120000' && stat.isSymbolicLink()) {
      const target = await hashBlob(readOptions, await readlink(diskPath))
      states.set(filePath, target === side.oid ? 'same' : 'changed')
    } else if (side.mode === '160000' && stat.isDirectory()) {
      const head = await readWorkingSubmoduleHead(diskPath, options)
      states.set(filePath, head === side.oid ? 'same' : 'changed')
    } else if (/^100[67][0-7]{2}$/.test(side.mode) && stat.isFile() && !filePath.includes('\n')) {
      regularFiles.push(filePath)
    } else {
      states.set(filePath, 'changed')
    }
  }
  if (regularFiles.length > 0) {
    // Hash as `git add` would, applying this path's clean filters and line-ending rules.
    const { stdout } = await gitExecFileAsync(['hash-object', '--stdin-paths'], {
      ...readOptions,
      stdin: `${regularFiles.join('\n')}\n`
    })
    const oids = stdout.split('\n')
    regularFiles.forEach((filePath, index) => {
      states.set(filePath, oids[index] === candidates.get(filePath)?.oid ? 'same' : 'changed')
    })
  }
  return states
}

/** Files that differ between `ref` and the working tree: staged, unstaged and untracked changes. */
export async function getRefWorkingTreeChanges(
  worktreePath: string,
  ref: string,
  options: GitRuntimeOptions = {}
): Promise<GitRefWorkingTreeChanges> {
  const readOptions: ReadOptions = {
    ...gitReadOptionsForWorktree(worktreePath, options),
    maxBuffer: MAX_GIT_SHOW_BYTES
  }
  const commitOid = await withGitFailureMessage(`Git could not resolve ${ref}.`, async () =>
    (
      await gitExecFileAsync(
        ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`],
        readOptions
      )
    ).stdout.trim()
  )
  const [diff, untracked] = await withGitFailureMessage(
    `Git could not compare ${ref} with the working tree.`,
    () =>
      Promise.all([
        gitExecFileAsync(
          ['diff', '--raw', '--no-abbrev', '--numstat', '-z', '-M', commitOid, '--'],
          readOptions
        ),
        gitExecFileAsync(['ls-files', '--others', '--exclude-standard', '-z', '--'], readOptions)
      ])
  )
  const entries: GitRefWorkingTreeChangeEntry[] = parseGitChangeList(diff.stdout)
  const deleted = readDeletedRefSides(diff.stdout)
  const hostWorktreePath = resolveWorktreeHostPath(worktreePath, options)
  const diskStates =
    deleted.size > 0 && hostWorktreePath
      ? await withGitFailureMessage('Git could not compare deleted files with the disk.', () =>
          diskMatchesRef(hostWorktreePath, deleted, readOptions, options)
        )
      : new Map<string, 'missing' | 'same' | 'changed'>()
  const listed = entries.filter((entry) => {
    const state = entry.status === 'deleted' ? diskStates.get(entry.path) : undefined
    if (state === 'changed') {
      // Out of the index but on disk with other content: the counts measured a deletion.
      entry.status = 'modified'
      delete entry.added
      delete entry.removed
    }
    return state !== 'same'
  })
  const listedPaths = new Set(entries.map((entry) => entry.path))
  for (const filePath of untracked.stdout.split('\0')) {
    // A trailing slash names a nested repository, which has no file content to compare.
    if (filePath && !filePath.endsWith('/') && !listedPaths.has(filePath)) {
      listed.push({ path: filePath, status: 'untracked' })
    }
  }
  // Interleave untracked files by path, the order Git lists the tracked ones in.
  listed.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  return { commitOid, entries: listed }
}
