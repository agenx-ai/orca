import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { writeRuntimeFile } from '@/runtime/files/mutations/runtime-file-mutation-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import { assertFileWriteApplied } from '../../../../../../shared/file-write/file-write-disk-precondition'

/** VS Code's Add to .gitignore: repo-relative paths, `\` as `/` and `[` escaped, one per line. */
export function appendGitignorePaths(content: string, paths: readonly string[]): string {
  const text = paths
    .map((path) => path.replace(/\\|\[/g, (match) => (match === '\\' ? '/' : `\\${match}`)))
    .join('\n')
  const lastLine = content.slice(content.lastIndexOf('\n') + 1)
  return `${content}${lastLine.trim() === '' ? '' : '\n'}${text}\n`
}

/**
 * Appends to the repo root's .gitignore on the repo's host; refuses a symbolic link, a file that
 * is not UTF-8 text, and a file that changed meanwhile.
 */
export async function appendRepoGitignore(
  context: RuntimeGitContext,
  paths: readonly string[]
): Promise<void> {
  const filePath = joinPath(context.worktreePath, '.gitignore')
  const rootEntries = await readRuntimeDirectory(context, context.worktreePath, {
    followSymlinks: false
  })
  if (rootEntries.some((entry) => entry.name === '.gitignore' && entry.isSymlink)) {
    throw new Error(
      translate(
        'sourceControl.changes.gitignoreSymlink',
        'The repository .gitignore is a symbolic link, so it was left unchanged.'
      )
    )
  }
  let current: string | null = null
  try {
    const read = await readRuntimeFileContent({
      target: context.target,
      filePath,
      relativePath: '.gitignore',
      worktreeId: context.worktreeId ?? undefined,
      connectionId: context.connectionId
    })
    current = read.isBinary ? null : read.content
  } catch {
    // Missing; the precondition below refuses if a file is there after all.
  }
  const written = await writeRuntimeFile(
    context,
    filePath,
    appendGitignorePaths(current ?? '', paths),
    undefined,
    {
      expectedSignature: getDiskBaselineSignature(current ?? ''),
      allowMissing: current === null,
      requireLosslessUtf8: true
    }
  )
  if (!written.ok && written.diskConflict === 'not-utf8') {
    throw new Error(
      translate(
        'sourceControl.changes.gitignoreNotUtf8',
        'The repository .gitignore is not UTF-8 text, so it was left unchanged.'
      )
    )
  }
  assertFileWriteApplied(written)
}
