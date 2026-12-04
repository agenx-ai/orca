import { lstat, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveGitMetadataPath } from '../../../shared/git/metadata/git-metadata-path'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

/** Git dir for a checkout or linked worktree; symlinked `.git` markers follow the same rules as discovery. */
export async function resolveNestedGitDir(repoPath: string): Promise<string | null> {
  const dotGit = join(repoPath, '.git')
  const markerPath = windowsFsPath(dotGit)
  const marker = await lstat(markerPath).catch(() => null)
  if (!marker) {
    return null
  }
  if (marker.isDirectory()) {
    return dotGit
  }
  if (marker.isSymbolicLink()) {
    const followed = await stat(markerPath).catch(() => null)
    if (followed?.isDirectory()) {
      return dotGit
    }
    if (!followed?.isFile()) {
      return null
    }
  } else if (!marker.isFile()) {
    return null
  }
  const content = await readFile(markerPath, 'utf8').catch(() => null)
  const firstLine = content?.split(/\r?\n/, 1)[0] ?? ''
  if (!firstLine.startsWith('gitdir:')) {
    return null
  }
  return resolveGitMetadataPath(repoPath, firstLine.slice('gitdir:'.length))
}

function metadataPath(gitDir: string, name: string): string {
  return windowsFsPath(join(gitDir, name))
}

/** A usable checkout has HEAD plus a reachable object store; linked worktrees keep objects in `commondir`. */
export async function isNestedGitCheckout(repoPath: string): Promise<boolean> {
  const gitDir = await resolveNestedGitDir(repoPath)
  if (!gitDir || (await stat(metadataPath(gitDir, 'HEAD')).catch(() => null))?.isFile() !== true) {
    return false
  }
  const commonDir = await readFile(metadataPath(gitDir, 'commondir'), 'utf8')
    .then((value) => resolveGitMetadataPath(gitDir, value))
    .catch(() => null)
  for (const directory of commonDir ? [gitDir, commonDir] : [gitDir]) {
    const objects = await stat(metadataPath(directory, 'objects')).catch(() => null)
    const refs = await stat(metadataPath(directory, 'refs')).catch(() => null)
    const packedRefs = await stat(metadataPath(directory, 'packed-refs')).catch(() => null)
    if (objects?.isDirectory() && (refs?.isDirectory() || packedRefs?.isFile())) {
      return true
    }
  }
  return false
}

export async function readNestedGitBranch(repoPath: string): Promise<string | null> {
  const gitDir = await resolveNestedGitDir(repoPath)
  if (!gitDir) {
    return null
  }
  try {
    const head = (await readFile(metadataPath(gitDir, 'HEAD'), 'utf8')).trim()
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : null
  } catch {
    return null
  }
}
