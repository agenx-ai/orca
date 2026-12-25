import { translate } from '@/i18n/i18n'
import { joinPath } from '@/lib/path'
import { readGitRevisionFileContent } from '@/components/editor/loading/git-revision-file-content'
import { getRuntimeGitRefWorkingTreeDiff } from '@/runtime/source-control/git/runtime-git-diff-client'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { isMissingRuntimePathError } from '@/runtime/files/metadata/runtime-file-metadata-client'
import {
  createRuntimePath,
  writeRuntimeFile
} from '@/runtime/files/mutations/runtime-file-mutation-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { DirEntry } from '../../../../../../../../shared/file-listing/directory-entry'
import { assertFileWriteApplied } from '../../../../../../../../shared/file-write/file-write-disk-precondition'

const GIT_LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1'

/** Why the revision's text cannot stand for its bytes; null when writing it back is faithful. */
export function unsafeRestoreContentReason(content: string): string | null {
  if (content.includes('\uFFFD')) {
    return translate(
      'sourceControl.views.commitFiles.restoreNotUtf8',
      'This version is not UTF-8 text, so Orca cannot restore it.'
    )
  }
  if (content.startsWith(GIT_LFS_POINTER_PREFIX)) {
    return translate(
      'sourceControl.views.commitFiles.restoreLfs',
      'This version is stored in Git LFS, so Orca cannot restore it.'
    )
  }
  return null
}

/**
 * The file as committed at `oid`: its blame text, or when blame cannot read it, the committed side
 * of a compare with the working tree (`compare` false where the host cannot compare).
 */
async function readRevisionText(
  context: RuntimeGitContext,
  oid: string,
  path: string,
  compare: boolean
): Promise<string> {
  const read = await readGitRevisionFileContent({ oid, path, git: context })
  if (!read.loadError) {
    return read.content
  }
  if (!compare) {
    throw new Error(read.loadError)
  }
  const diff = await getRuntimeGitRefWorkingTreeDiff(
    context,
    { commitOid: oid, filePath: path },
    { wakeWslDistro: true }
  )
  if (diff.kind !== 'text') {
    throw new Error(
      translate(
        'sourceControl.views.commitFiles.restoreNotUtf8',
        'This version is not UTF-8 text, so Orca cannot restore it.'
      )
    )
  }
  if (diff.largeDiffRenderLimit?.limited) {
    throw new Error(
      translate(
        'sourceControl.views.commitFiles.restoreTooLarge',
        'This version is too large, so Orca cannot restore it.'
      )
    )
  }
  return diff.originalContent
}

/** Directories from the repo root down to the file's parent, nearest the root first. */
function parentDirectories(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/**
 * Refuses a symbolic link at the file's path, and creates the parent directories a later commit
 * removed; the deepest existing directory lists the file's own entry.
 */
async function prepareWorkingPath(context: RuntimeGitContext, path: string): Promise<void> {
  const directories = ['', ...parentDirectories(path)]
  const missing: string[] = []
  let parentEntries: DirEntry[] | null = null
  while (parentEntries === null) {
    const directory = directories.pop() ?? ''
    try {
      parentEntries = await readRuntimeDirectory(
        context,
        directory ? joinPath(context.worktreePath, directory) : context.worktreePath,
        { followSymlinks: false }
      )
    } catch (error) {
      if (!directory || !isMissingRuntimePathError(error)) {
        throw error
      }
      missing.unshift(directory)
    }
  }
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (
    missing.length === 0 &&
    parentEntries.some((entry) => entry.name === name && entry.isSymlink)
  ) {
    throw new Error(
      translate(
        'sourceControl.views.commitFiles.restoreSymlink',
        'The working tree has a symbolic link at this path, so Orca left it unchanged.'
      )
    )
  }
  for (const directory of missing) {
    await createRuntimePath(context, joinPath(context.worktreePath, directory), 'directory')
  }
}

/** Writes `path` as committed at `oid` into the working tree; the index is left alone. */
export async function restoreCommitFile(
  context: RuntimeGitContext,
  oid: string,
  path: string,
  compare: boolean
): Promise<void> {
  const content = await readRevisionText(context, oid, path, compare)
  const unsafe = unsafeRestoreContentReason(content)
  if (unsafe) {
    throw new Error(unsafe)
  }
  await prepareWorkingPath(context, path)
  assertFileWriteApplied(
    await writeRuntimeFile(context, joinPath(context.worktreePath, path), content)
  )
}
