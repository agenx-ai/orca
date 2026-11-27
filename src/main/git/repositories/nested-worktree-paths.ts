import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import {
  foldWslUncPathCaseInsensitiveParts,
  parseWslUncPath,
  toWindowsWslUncPath
} from '../../../shared/file-access/wsl-paths'
import {
  GUEST_ROOTED_PATH,
  resolveGitMetadataPath
} from '../../../shared/git/metadata/git-metadata-path'
import {
  knownWslAutomountRoots,
  wslDrivePathUnderRoots
} from '../../wsl/filesystem/wsl-automount-root'
import {
  realpathAcrossWslDriveMount,
  windowsFsPath
} from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { resolveNestedGitDir } from './nested-repo-head-branch'

function resolveGitdirPath(baseDir: string, link: string, repoDistro?: string): string | null {
  if (process.platform === 'win32' && GUEST_ROOTED_PATH.test(link)) {
    const distro = parseWslUncPath(baseDir)?.distro ?? repoDistro
    // Keep the distro through the reverse lookup, even when the checkout lives on /mnt/c.
    return distro
      ? toWindowsWslUncPath(link, distro)
      : wslDrivePathUnderRoots(link, knownWslAutomountRoots())
  }
  return resolveGitMetadataPath(baseDir, link)
}

async function readGitdirLink(worktreePath: string, repoDistro?: string): Promise<string | null> {
  const marker = await readFile(windowsFsPath(join(worktreePath, '.git')), 'utf8').catch(() => null)
  const firstLine = marker?.split(/\r?\n/, 1)[0] ?? ''
  if (!firstLine.startsWith('gitdir:')) {
    return null
  }
  return resolveGitdirPath(worktreePath, firstLine.slice('gitdir:'.length).trim(), repoDistro)
}

function sameCanonicalPath(left: string, right: string): boolean {
  if (process.platform !== 'win32') {
    return left === right
  }
  const comparable = (path: string) => {
    const fsPath = windowsFsPath(path)
    return foldWslUncPathCaseInsensitiveParts(fsPath) ?? fsPath.toLowerCase()
  }
  return comparable(left) === comparable(right)
}

/** Linked worktree roots of a main checkout; linked checkouts return nothing. */
export async function listLinkedWorktreePaths(
  repoPath: string,
  signal?: AbortSignal
): Promise<string[]> {
  const gitDir = await resolveNestedGitDir(repoPath)
  if (!gitDir) {
    return []
  }
  const commonDir = await readFile(windowsFsPath(join(gitDir, 'commondir')), 'utf8').catch(
    () => null
  )
  if (commonDir !== null) {
    return []
  }
  const worktreesDir = join(gitDir, 'worktrees')
  const dirents = await readdir(windowsFsPath(worktreesDir), { withFileTypes: true }).catch(
    () => []
  )
  const distro = parseWslUncPath(repoPath)?.distro
  const paths: string[] = []
  for (const dirent of dirents) {
    if (signal?.aborted) {
      break
    }
    if (!dirent.isDirectory()) {
      continue
    }
    const adminDir = join(worktreesDir, dirent.name)
    const adminCanonical = await realpathAcrossWslDriveMount(adminDir).catch(() => null)
    if (!adminCanonical) {
      continue
    }
    const marker = await readFile(windowsFsPath(join(adminCanonical, 'gitdir')), 'utf8').catch(
      () => null
    )
    const gitdirPath = marker?.trim()
    if (!gitdirPath) {
      continue
    }
    const resolvedGitdir = resolveGitdirPath(adminCanonical, gitdirPath, distro)
    if (!resolvedGitdir) {
      continue
    }
    const worktreePath = dirname(resolvedGitdir)
    const directory = await stat(windowsFsPath(worktreePath)).catch(() => null)
    if (!directory?.isDirectory()) {
      continue
    }
    // A stale admin entry can outlive a removed worktree whose path now holds another repo.
    const backlink = await readGitdirLink(worktreePath, distro)
    const backlinkCanonical = backlink
      ? await realpathAcrossWslDriveMount(backlink).catch(() => null)
      : null
    if (!backlinkCanonical || !sameCanonicalPath(backlinkCanonical, adminCanonical)) {
      continue
    }
    const canonical = await realpathAcrossWslDriveMount(worktreePath).catch(() => null)
    if (canonical) {
      const wsl = parseWslUncPath(canonical)
      // Keep the caller's share spelling so folder discovery can compare it with the workspace root.
      paths.push(
        wsl && distro?.toLowerCase() === wsl.distro.toLowerCase()
          ? win32.resolve(repoPath, wsl.linuxPath)
          : canonical
      )
    }
  }
  return paths.sort()
}
