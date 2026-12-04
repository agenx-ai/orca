import { readFile, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  NestedRepoCandidate,
  NestedRepoScanResult
} from '../../shared/project/groups/project-group-types'
import { FOLDER_ROOT_REPO_PATH } from '../../shared/folder-workspaces/folder-nested-git'
import { inspectGitRepoAccessAsync } from '../git/repositories/discovery/repo-detection'
import {
  isHardSkippedNestedRepoPath,
  nestedRepoDirectoryIgnore,
  nestedRepoPathKey,
  normalizeNestedRepoScanOptions,
  readNestedRepoGitignoreRules,
  type NestedRepoDirectoryEntry,
  type NestedRepoScanFilesystem,
  type TraversalFolder
} from './nested-repo-scan-rules'
import { hasGitMarker, mayNeedGitDiscovery } from './nested-repo-git-markers'

/** Only what traversal reads later: child folders and the .gitignore marker. */
function traversalEntries(entries: NestedRepoDirectoryEntry[]): NestedRepoDirectoryEntry[] {
  return entries.filter(
    (entry) => entry.name === '.gitignore' || (entry.isDirectory && !entry.isSymlink)
  )
}

/** `.git` or bare-repository names in a listing; the filesystem probe confirms them. */
function listsGitMarker(entries: NestedRepoDirectoryEntry[]): boolean {
  const names = new Set(entries.map((entry) => entry.name))
  return names.has('.git') || (names.has('HEAD') && names.has('objects') && names.has('refs'))
}

async function readLocalDirectory(dirPath: string): Promise<NestedRepoDirectoryEntry[]> {
  // Dirents avoid per-child stat and prevent symlink traversal outside the selected folder.
  const entries = await readdir(dirPath, { withFileTypes: true })
  return entries.map((entry) => ({
    name: entry.name,
    isDirectory: entry.isDirectory(),
    isSymlink: entry.isSymbolicLink()
  }))
}

export async function scanNestedRepos(args: {
  path: string
  options?: unknown
  filesystem?: NestedRepoScanFilesystem
  signal?: AbortSignal
  onProgress?: (scan: NestedRepoScanResult) => void
  onCandidate?: (repo: NestedRepoCandidate) => Promise<void>
  /** Extra roots from git.scanRepositories, relative to `path` (segments joined with `/` by the caller). */
  extraRoots?: readonly { path: string; segments: readonly string[] }[]
  ignoredFolders?: readonly string[]
  /** Repo paths relative to `path`, from git.ignoredRepositories. */
  ignoredRepositories?: readonly string[]
  /** Folder scans use VS Code depth semantics; other callers keep the historical boundary. */
  vsCodeDepth?: boolean
  includeRootRepo?: boolean
}): Promise<NestedRepoScanResult> {
  const startedAt = Date.now()
  const options = normalizeNestedRepoScanOptions(args.options)
  const repos: NestedRepoCandidate[] = []
  const extraIgnoredFolders = args.ignoredFolders?.length ? new Set(args.ignoredFolders) : undefined
  const ignoredRepositories = new Set((args.ignoredRepositories ?? []).map(nestedRepoPathKey))
  const discoveredRepoPaths = new Set<string>()
  let truncated = false,
    timedOut = false,
    stopped = false
  const filesystem = args.filesystem ?? {
    readDirectory: readLocalDirectory,
    readTextFile: (path: string) => readFile(path, 'utf8'),
    joinPath: join,
    basename,
    hasGitMarker,
    isSelectedPathGitRepo: async (path: string) =>
      (await mayNeedGitDiscovery(path, args.signal)) &&
      !args.signal?.aborted &&
      ((await inspectGitRepoAccessAsync(path)).isRepo || (await hasGitMarker(path)))
  }
  const buildResult = (selectedPathKind: NestedRepoScanResult['selectedPathKind']) => ({
    selectedPath: args.path,
    selectedPathKind,
    repos: [...repos],
    truncated,
    timedOut,
    stopped,
    durationMs: Date.now() - startedAt,
    maxDepth: options.maxDepth,
    maxRepos: options.maxRepos,
    timeoutMs: options.timeoutMs
  })
  const noteAbort = (): boolean => {
    if (!args.signal?.aborted) {
      return false
    }
    stopped = true
    return true
  }
  const emitProgress = (): void => {
    args.onProgress?.(buildResult('non_git_folder'))
  }

  // Folder scans behave like VS Code subfolder detection: a folder inside a parent work tree still
  // scans its children. The import flow keeps treating an inside-work-tree selection as one repo.
  if (!args.vsCodeDepth && (await filesystem.isSelectedPathGitRepo(args.path))) {
    return buildResult('git_repo')
  }
  if (noteAbort()) {
    return buildResult('non_git_folder')
  }

  const addRepo = (path: string, displayName: string, depth: number): Promise<void> | undefined => {
    if (discoveredRepoPaths.has(path)) {
      return
    }
    discoveredRepoPaths.add(path)
    const repo = { path, displayName, depth }
    repos.push(repo)
    emitProgress()
    return args.onCandidate?.(repo)
  }

  if (
    args.includeRootRepo === true &&
    !ignoredRepositories.has(FOLDER_ROOT_REPO_PATH) &&
    (await filesystem.hasGitMarker(args.path, true)) &&
    !noteAbort()
  ) {
    await addRepo(args.path, filesystem.basename(args.path), 0)
  }

  const foldersToTraverse: (TraversalFolder | undefined)[] = [
    { path: args.path, depth: 0, segments: [], ignoreRules: [] }
  ]
  const extraRoots = [...(args.extraRoots ?? [])].sort((left, right) =>
    left.segments.join('/').localeCompare(right.segments.join('/'))
  )
  for (const root of extraRoots) {
    if (repos.length >= options.maxRepos) {
      truncated = true
      break
    }
    if (options.timeoutMs !== null && Date.now() - startedAt > options.timeoutMs) {
      timedOut = true
      break
    }
    if (noteAbort()) {
      break
    }
    if (isHardSkippedNestedRepoPath(root.segments)) {
      continue
    }
    if (ignoredRepositories.has(nestedRepoPathKey(root.segments.join('/')))) {
      continue
    }
    if (await filesystem.hasGitMarker(root.path)) {
      await addRepo(root.path, filesystem.basename(root.path), Math.max(1, root.segments.length))
    }
  }
  let nextFolderIndex = 0

  while (nextFolderIndex < foldersToTraverse.length) {
    if (repos.length >= options.maxRepos) {
      truncated = true
      break
    }
    if (options.timeoutMs !== null && Date.now() - startedAt > options.timeoutMs) {
      timedOut = true
      break
    }
    if (noteAbort()) {
      break
    }
    const currentFolder = foldersToTraverse[nextFolderIndex++]!
    // Release processed paths and inherited ignore rules before the next filesystem await.
    foldersToTraverse[nextFolderIndex - 1] = undefined
    if (nextFolderIndex >= 64 && nextFolderIndex * 2 >= foldersToTraverse.length) {
      foldersToTraverse.splice(0, nextFolderIndex)
      nextFolderIndex = 0
    }
    if (
      args.vsCodeDepth
        ? options.maxDepth !== -1 && currentFolder.depth >= options.maxDepth
        : currentFolder.depth > options.maxDepth
    ) {
      continue
    }

    let entries: NestedRepoDirectoryEntry[]
    try {
      entries = currentFolder.entries ?? (await filesystem.readDirectory(currentFolder.path))
    } catch {
      continue
    }
    if (noteAbort()) {
      break
    }
    const currentIgnoreRules = [
      ...currentFolder.ignoreRules,
      ...(await readNestedRepoGitignoreRules({
        folderPath: currentFolder.path,
        entries,
        filesystem,
        baseSegments: currentFolder.segments
      }))
    ]
    const childDepth = currentFolder.depth + 1
    // Folder scans list a child only when they will read its contents anyway.
    const listChildren =
      args.vsCodeDepth === true && (options.maxDepth === -1 || childDepth < options.maxDepth)

    const dirs = entries
      .filter((entry) => entry.isDirectory && !entry.isSymlink)
      .sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of dirs) {
      const name = entry.name
      if (repos.length >= options.maxRepos) {
        truncated = true
        break
      }
      if (options.timeoutMs !== null && Date.now() - startedAt > options.timeoutMs) {
        timedOut = true
        break
      }
      if (noteAbort()) {
        break
      }
      const childSegments = [...currentFolder.segments, name]
      const ignore = nestedRepoDirectoryIgnore(
        name,
        childSegments,
        currentIgnoreRules,
        extraIgnoredFolders
      )
      // VS Code's folder scan does not read .gitignore: a hidden folder can still be a repository,
      // but its contents stay unscanned.
      if (ignore === 'skipped' || (ignore === 'gitignored' && !args.vsCodeDepth)) {
        continue
      }
      const childPath = filesystem.joinPath(currentFolder.path, name)
      // A listed child takes its markers from that listing; others get the filesystem marker
      // probe, which avoids per-directory Git spawns over SSH.
      const childEntries =
        listChildren && ignore === null
          ? await Promise.resolve(filesystem.readDirectory(childPath)).catch(() => undefined)
          : undefined
      const childHasGitMarker = childEntries
        ? listsGitMarker(childEntries) && (await filesystem.hasGitMarker(childPath))
        : await filesystem.hasGitMarker(childPath)
      if (noteAbort()) {
        break
      }
      if (
        childHasGitMarker &&
        !ignoredRepositories.has(nestedRepoPathKey(childSegments.join('/')))
      ) {
        await addRepo(childPath, filesystem.basename(childPath), childDepth)
      }
      // Imports hide a repository's contents; folder scans look inside work trees, as VS Code does,
      // but not inside bare repositories.
      const descend = args.vsCodeDepth
        ? childEntries !== undefined &&
          (!childHasGitMarker || childEntries.some((child) => child.name === '.git'))
        : currentFolder.depth < options.maxDepth && !childHasGitMarker
      // Breadth-first traversal spends the bounded scan on nearby siblings before deep branches.
      if (descend) {
        foldersToTraverse.push({
          path: childPath,
          depth: childDepth,
          segments: childSegments,
          ignoreRules: currentIgnoreRules,
          ...(childEntries ? { entries: traversalEntries(childEntries) } : {})
        })
      }
    }
  }

  return buildResult('non_git_folder')
}
