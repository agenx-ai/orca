import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { joinWorktreeRelativePath } from '../../../runtime/files/paths/runtime-relative-paths'

/**
 * Local endpoints only: prove a workspace-relative path resolves inside the selected workspace
 * root, following every symlink that already exists. Remote endpoints run their own resolution
 * and root checks, so the desktop never inspects a path on another machine.
 */

function isPathInsideRoot(root: string, target: string): boolean {
  const relativePath = relative(root, target)
  return (
    relativePath === '' ||
    (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  )
}

/** Real path of `path`, or of its deepest existing ancestor with the missing suffix appended. */
async function realPathAllowingMissing(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw error
    }
    const parent = dirname(path)
    if (parent === path) {
      return path
    }
    return join(await realPathAllowingMissing(parent), basename(path))
  }
}

/** The workspace root itself, resolved; a missing or unreadable root refuses the call. */
export async function resolveLocalWorkspaceRoot(rootPath: string): Promise<string> {
  const root = await realpath(rootPath)
  return root
}

/** Throw unless every path stays inside `rootPath` once symlinks are resolved. */
export async function assertLocalWorkspacePathsInsideRoot(
  rootPath: string,
  relativePaths: readonly string[]
): Promise<void> {
  const root = await resolveLocalWorkspaceRoot(rootPath)
  for (const relativePath of relativePaths) {
    const target = await realPathAllowingMissing(joinWorktreeRelativePath(rootPath, relativePath))
    if (!isPathInsideRoot(root, target)) {
      throw new Error('path is outside the workspace')
    }
  }
}
