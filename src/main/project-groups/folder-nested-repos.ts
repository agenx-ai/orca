import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, posix, relative, sep } from 'node:path'
import {
  FOLDER_ROOT_REPO_PATH,
  type FolderNestedRepo
} from '../../shared/folder-workspaces/folder-nested-git'
import {
  isNestedGitCheckout,
  readNestedGitBranch
} from '../git/repositories/nested-repo-head-branch'
import { listLinkedWorktreePaths } from '../git/repositories/nested-worktree-paths'
import {
  listGitlinkSubmodulePaths,
  listIndexedGitlinks,
  listSubmodulePaths,
  resolveSubmoduleWorktreePath
} from '../git/source-control/submodules/submodule-paths'
import { rawRelativePathInsideRoot } from '../filesystem/raw-path-containment'
import { realpathAcrossWslDriveMount } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { nestedRepoPathKey } from './nested-repo-scan-rules'

function isInside(parent: string, path: string): boolean {
  const inside = relative(parent, path)
  return !isAbsolute(inside) && inside !== '..' && !inside.startsWith(`..${sep}`)
}

/** Folder-relative path of a submodule path declared in a parent's .gitmodules. */
function declaredSubmodulePath(parentRelativePath: string, submodulePath: string): string {
  const path = submodulePath.replace(/^[\\/]+|[\\/]+$/g, '').replace(/[\\/]+/g, '/')
  return parentRelativePath === FOLDER_ROOT_REPO_PATH ? path : `${parentRelativePath}/${path}`
}

/** Realpath of `path`, or of its nearest existing ancestor when it does not exist yet. */
async function canonicalLocation(path: string): Promise<string | null> {
  for (let current = path; ; current = dirname(current)) {
    const canonical = await realpath(current).catch(() => null)
    if (canonical || dirname(current) === current) {
      return canonical
    }
  }
}

/**
 * Initialized submodules become child rows of their parent repository; uninitialized ones are
 * listed on the parent. Both share detectSubmodulesLimit per parent; maxRepos still caps the
 * folder. Either cap reports truncation. Declared paths that resolve outside the parent are skipped.
 */
export async function collectSubmoduleRepos(args: {
  folderPath: string
  repos: FolderNestedRepo[]
  limit: number
  maxRepos: number
  ignored: ReadonlySet<string>
  ignoredAbsolute: ReadonlySet<string>
  signal?: AbortSignal
}): Promise<{ repos: FolderNestedRepo[]; truncated: boolean }> {
  const repos = [...args.repos]
  const indexByKey = new Map(
    repos.map((repo, index) => [nestedRepoPathKey(repo.relativePath), index] as const)
  )
  let index = 0
  let truncated = false
  while (index < repos.length) {
    if (args.signal?.aborted) {
      break
    }
    const parentIndex = index++
    const parent = repos[parentIndex]!
    const parentPath = join(args.folderPath, ...parent.relativePath.split('/'))
    const gitmodules = join(parentPath, '.gitmodules')
    const marker = await lstat(gitmodules).catch(() => null)
    if (!marker?.isFile()) {
      continue
    }
    // Uninitialized submodules have no child checkout but still offer init/update/sync.
    repos[parentIndex] = { ...parent, hasSubmodules: true }
    if (args.limit <= 0) {
      continue
    }
    const parentCanonical = await realpath(parentPath).catch(() => null)
    if (!parentCanonical) {
      continue
    }
    const uninitialized: string[] = []
    let detected = 0
    // A stale .gitmodules entry without an index gitlink is neither a submodule nor counted.
    const submodulePaths = await listGitlinkSubmodulePaths(parentPath, { signal: args.signal })
    for (const submodulePath of submodulePaths) {
      if (args.signal?.aborted) {
        break
      }
      let resolved: string
      try {
        resolved = resolveSubmoduleWorktreePath(parentPath, submodulePath)
      } catch {
        continue
      }
      const canonical = await realpath(resolved).catch(() => null)
      if (!canonical || !(await isNestedGitCheckout(canonical))) {
        const location = canonical ?? (await canonicalLocation(resolved))
        const declared = declaredSubmodulePath(parent.relativePath, submodulePath)
        if (
          !location ||
          !isInside(parentCanonical, location) ||
          args.ignored.has(nestedRepoPathKey(declared))
        ) {
          continue
        }
        if (detected >= args.limit) {
          truncated = true
          break
        }
        detected++
        uninitialized.push(declared)
        continue
      }
      const inside = relative(parentCanonical, canonical)
      if (!inside || !isInside(parentCanonical, canonical)) {
        continue
      }
      const relativePath = posix.join(parent.relativePath, inside.split(sep).join('/'))
      const key = nestedRepoPathKey(relativePath)
      if (args.ignored.has(key)) {
        continue
      }
      if (args.ignoredAbsolute.size > 0 && args.ignoredAbsolute.has(canonical)) {
        continue
      }
      if (detected >= args.limit) {
        truncated = true
        break
      }
      detected++
      const existingIndex = indexByKey.get(key)
      if (existingIndex !== undefined) {
        // The folder scan or a git.scanRepositories entry found the checkout as its own row.
        const existing = repos[existingIndex]!
        if (!existing.isSubmodule) {
          repos[existingIndex] = {
            ...existing,
            depth: parent.depth + 1,
            isSubmodule: true,
            parentRelativePath: parent.relativePath
          }
        }
        continue
      }
      if (repos.length >= args.maxRepos) {
        truncated = true
        break
      }
      indexByKey.set(key, repos.length)
      repos.push({
        relativePath,
        displayName: basename(canonical),
        depth: parent.depth + 1,
        branch: await readNestedGitBranch(canonical),
        isSubmodule: true,
        parentRelativePath: parent.relativePath
      })
    }
    if (uninitialized.length > 0) {
      repos[parentIndex] = { ...repos[parentIndex]!, uninitializedSubmodules: uninitialized }
    }
  }
  return { repos, truncated }
}

/** Submodule actions depend on .gitmodules, not on whether submodule rows were detected. */
export async function markHasSubmodules(
  folderPath: string,
  repos: FolderNestedRepo[],
  signal?: AbortSignal
): Promise<FolderNestedRepo[]> {
  const marked = [...repos]
  for (let index = 0; index < marked.length; index++) {
    if (signal?.aborted) {
      break
    }
    const repo = marked[index]!
    if (repo.hasSubmodules) {
      continue
    }
    const marker = await lstat(
      join(folderPath, ...repo.relativePath.split('/'), '.gitmodules')
    ).catch(() => null)
    if (marker?.isFile()) {
      marked[index] = { ...repo, hasSubmodules: true }
    }
  }
  return marked
}

/**
 * The folder scan looks inside repositories, so it also returns submodule checkouts. They are rows
 * only as collectSubmoduleRepos lists them (git.detectSubmodules and its limit); other checkouts a
 * scanned repository declares in .gitmodules and records as a gitlink are dropped. Undeclared
 * nested repositories stay, and so does one a stale .gitmodules entry names without a gitlink.
 */
export async function dropUnlistedSubmoduleCheckouts(args: {
  folderPath: string
  repos: FolderNestedRepo[]
  signal?: AbortSignal
}): Promise<FolderNestedRepo[]> {
  const keys = args.repos.map((repo) => nestedRepoPathKey(repo.relativePath))
  const scanned = new Set(keys)
  const declared = new Set<string>()
  for (const [index, parent] of args.repos.entries()) {
    if (args.signal?.aborted) {
      break
    }
    // Only a repository with another scanned repository inside can declare one of them.
    const prefix = keys[index] === FOLDER_ROOT_REPO_PATH ? '' : `${keys[index]}/`
    if (!keys.some((key, childIndex) => childIndex !== index && key.startsWith(prefix))) {
      continue
    }
    const parentPath = join(args.folderPath, ...parent.relativePath.split('/'))
    const marker = await lstat(join(parentPath, '.gitmodules')).catch(() => null)
    if (!marker?.isFile()) {
      continue
    }
    // Only paths that hold a scanned repository are worth asking the index about.
    const candidates = (await listSubmodulePaths(parentPath, { signal: args.signal })).filter(
      (submodulePath) =>
        scanned.has(nestedRepoPathKey(declaredSubmodulePath(parent.relativePath, submodulePath)))
    )
    if (args.signal?.aborted || candidates.length === 0) {
      continue
    }
    const gitlinks = await listIndexedGitlinks(parentPath, candidates, {
      signal: args.signal
    }).catch(() => candidates)
    for (const submodulePath of args.signal?.aborted ? [] : gitlinks) {
      declared.add(nestedRepoPathKey(declaredSubmodulePath(parent.relativePath, submodulePath)))
    }
  }
  return args.repos.filter(
    (repo, index) => repo.isSubmodule === true || !declared.has(keys[index]!)
  )
}

/**
 * Linked worktrees become child rows of their main repository.
 * Only worktrees inside the folder are addressable by nested selectors.
 */
export async function collectWorktreeRepos(args: {
  folderPath: string
  repos: FolderNestedRepo[]
  limit: number
  maxRepos: number
  ignored: ReadonlySet<string>
  ignoredAbsolute: ReadonlySet<string>
  signal?: AbortSignal
}): Promise<{ repos: FolderNestedRepo[]; truncated: boolean }> {
  const repos = [...args.repos]
  const indexByKey = new Map(
    repos.map((repo, index) => [nestedRepoPathKey(repo.relativePath), index] as const)
  )
  let truncated = false
  for (let index = 0; index < repos.length; index++) {
    if (args.signal?.aborted) {
      break
    }
    const parent = repos[index]!
    if (parent.isWorktree) {
      continue
    }
    const parentPath = join(args.folderPath, ...parent.relativePath.split('/'))
    const parentCanonical = await realpathAcrossWslDriveMount(parentPath).catch(() => null)
    if (!parentCanonical) {
      continue
    }
    let detected = 0
    for (const worktreePath of await listLinkedWorktreePaths(parentPath, args.signal)) {
      if (args.signal?.aborted) {
        break
      }
      const canonical = await realpathAcrossWslDriveMount(worktreePath).catch(() => null)
      if (!canonical || canonical === parentCanonical) {
        continue
      }
      const inside = rawRelativePathInsideRoot(args.folderPath, canonical)
      if (!inside || !(await isNestedGitCheckout(canonical))) {
        continue
      }
      const relativePath = inside.split(sep).filter(Boolean).join('/')
      const key = nestedRepoPathKey(relativePath)
      if (args.ignored.has(key)) {
        continue
      }
      if (args.ignoredAbsolute.size > 0 && args.ignoredAbsolute.has(canonical)) {
        continue
      }
      const beyondLimit = detected >= args.limit
      detected++
      if (beyondLimit) {
        truncated = true
        continue
      }
      const existingIndex = indexByKey.get(key)
      if (existingIndex !== undefined) {
        const existing = repos[existingIndex]!
        if (!existing.isSubmodule && !existing.isWorktree) {
          repos[existingIndex] = {
            ...existing,
            depth: parent.depth + 1,
            isWorktree: true,
            parentRelativePath: parent.relativePath
          }
        }
        continue
      }
      if (repos.length >= args.maxRepos) {
        truncated = true
        continue
      }
      indexByKey.set(key, repos.length)
      repos.push({
        relativePath,
        displayName: basename(canonical),
        depth: parent.depth + 1,
        branch: await readNestedGitBranch(canonical),
        isWorktree: true,
        parentRelativePath: parent.relativePath
      })
    }
  }
  return { repos, truncated }
}
