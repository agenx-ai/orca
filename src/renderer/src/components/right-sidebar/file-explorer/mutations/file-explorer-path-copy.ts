import { basename, dirname, joinPath } from '@/lib/path'
import {
  copyRuntimePath,
  createRuntimePath,
  deleteRuntimePath
} from '@/runtime/files/mutations/runtime-file-mutation-client'
import { runtimePathExists } from '@/runtime/files/metadata/runtime-file-metadata-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import { copyNameCandidate } from '../../../../../../shared/file-import/import-copy-name'
import type { FileExplorerOperationGuard } from '../navigation/file-explorer-operation-owner'

const MAX_EEXIST_RETRIES = 10

export function fileExplorerOperationContext(
  worktreeId: string | null,
  worktreePath: string,
  guard: FileExplorerOperationGuard
): RuntimeFileOperationArgs {
  return {
    target: guard.route.target,
    worktreeId,
    worktreePath,
    connectionId: guard.route.connectionId,
    expectedExecutionHostId: guard.route.expectedExecutionHostId,
    expectedSshTargetId: guard.route.expectedSshTargetId,
    expectedSshConnectionGeneration: guard.route.expectedSshConnectionGeneration
  }
}

/** VS Code explorer.incrementalNaming=simple: a file keeps its extension last, a folder its whole name. */
export function fileExplorerCopyName(name: string, isDirectory: boolean, copy: number): string {
  if (copy === 0) {
    return name
  }
  if (!isDirectory) {
    return copyNameCandidate(name, copy)
  }
  return copy === 1 ? `${name} copy` : `${name} copy ${copy}`
}

export function isEexistError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.message.includes('EEXIST') || err.message.includes('already exists'))
  )
}

/** First free name for `sourcePath` in `destDir`; a copy beside its source never keeps the source's name. */
export async function findFreeFileExplorerName(
  context: RuntimeFileOperationArgs,
  sourcePath: string,
  destDir: string,
  isDirectory: boolean
): Promise<{ name: string; copy: number }> {
  const name = basename(sourcePath)
  let copy = dirname(sourcePath) === destDir ? 1 : 0
  while (
    await runtimePathExists(
      context,
      joinPath(destDir, fileExplorerCopyName(name, isDirectory, copy))
    )
  ) {
    copy += 1
  }
  return { name: fileExplorerCopyName(name, isDirectory, copy), copy }
}

/** A failed folder copy whose partly filled top-level folder could not be removed. */
export class FileExplorerIncompleteCopyError extends Error {
  constructor(
    readonly destination: string,
    readonly reason: unknown
  ) {
    super(reason instanceof Error ? reason.message : String(reason))
    this.name = 'FileExplorerIncompleteCopyError'
  }
}

export type FileExplorerCopyRequest = {
  context: RuntimeFileOperationArgs
  guard: FileExplorerOperationGuard
  sourcePath: string
  isDirectory: boolean
  /** A linked folder is skipped rather than copied through: hosts would follow the link. */
  isSymlink?: boolean
  listDir: (dirPath: string) => Promise<DirEntry[]>
}

/** `destination` is null when the source itself was a skipped folder link. */
export type FileExplorerCopyOutcome = { destination: string | null; skippedSymlinks: number }

type CopyRun = FileExplorerCopyRequest & { skippedSymlinks: number }

/** Hosts copy single files only; a folder is recreated level by level from its listings. */
async function copyFolderContents(run: CopyRun, sourceDir: string, destDir: string): Promise<void> {
  for (const entry of await run.listDir(sourceDir)) {
    if (entry.isSymlink) {
      run.skippedSymlinks += 1
      continue
    }
    const from = joinPath(sourceDir, entry.name)
    const to = joinPath(destDir, entry.name)
    run.guard.assertCurrent()
    if (entry.isDirectory) {
      await createRuntimePath(run.context, to, 'directory')
      await copyFolderContents(run, from, to)
    } else {
      await copyRuntimePath(run.context, from, to)
    }
  }
}

async function createTopLevelCopy(run: CopyRun, destination: string): Promise<void> {
  run.guard.assertCurrent()
  await (run.isDirectory
    ? createRuntimePath(run.context, destination, 'directory')
    : copyRuntimePath(run.context, run.sourcePath, destination))
}

/** Fills a folder this copy created; on failure removes only that folder. */
async function fillFolderCopy(run: CopyRun, destination: string): Promise<void> {
  try {
    await copyFolderContents(run, run.sourcePath, destination)
  } catch (err) {
    try {
      await deleteRuntimePath(run.context, destination, true, { permanent: true })
    } catch {
      throw new FileExplorerIncompleteCopyError(destination, err)
    }
    throw err
  }
}

/** Copies into `destDir` under the first free name; only the top-level name retries when claimed meanwhile. */
export async function copyFileExplorerPathToDir(
  request: FileExplorerCopyRequest & { destDir: string }
): Promise<FileExplorerCopyOutcome> {
  if (request.isSymlink && request.isDirectory) {
    return { destination: null, skippedSymlinks: 1 }
  }
  const run: CopyRun = { ...request, skippedSymlinks: 0 }
  const name = basename(request.sourcePath)
  let { copy } = await findFreeFileExplorerName(
    request.context,
    request.sourcePath,
    request.destDir,
    request.isDirectory
  )
  for (let retries = 0; ; retries += 1) {
    const destination = joinPath(
      request.destDir,
      fileExplorerCopyName(name, request.isDirectory, copy)
    )
    try {
      await createTopLevelCopy(run, destination)
    } catch (err) {
      if (isEexistError(err) && retries < MAX_EEXIST_RETRIES) {
        copy += 1
        continue
      }
      throw err
    }
    if (request.isDirectory) {
      await fillFolderCopy(run, destination)
    }
    return { destination, skippedSymlinks: run.skippedSymlinks }
  }
}

/** Copies to an exact path, as a redo of an earlier copy does. */
export async function copyFileExplorerPathTo(
  request: FileExplorerCopyRequest & { destination: string }
): Promise<void> {
  const run: CopyRun = { ...request, skippedSymlinks: 0 }
  await createTopLevelCopy(run, request.destination)
  if (request.isDirectory) {
    await fillFolderCopy(run, request.destination)
  }
}
