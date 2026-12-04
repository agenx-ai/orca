import { getRelativePathInsideRoot, joinPath } from '@/lib/path'
import { isClientLocalReadOnlyTab } from '@/lib/files/access/local-file-access'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { isVirtualEditorFile } from '@/store/slices/editor/tabs/editor-tab-content-type'
import type { Translate } from '@/i18n/use-translate'
import { translate } from '@/i18n/i18n'
import {
  isRuntimePathAbsolute,
  normalizeRuntimePathForComparison,
  splitPathSegments
} from '../../../../../../shared/file-access/cross-platform-path'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
import { shouldIncludeFileExplorerEntry } from '../../../right-sidebar/file-explorer/tree/file-explorer-entries'
import type {
  FileExplorerDirMore,
  FileExplorerOperationOwner,
  TreeNode
} from '../../../right-sidebar/file-explorer/tree/file-explorer-types'
import { getEditorDisplayLabel } from './editor-labels'

export type BreadcrumbSegment = {
  name: string
  path: string
  /** Directory containing this segment; clicking the segment lists this directory (VS Code behavior). */
  parentDirPath: string
  isFile: boolean
}

export type BreadcrumbTreeDirState = {
  children: TreeNode[]
  loading: boolean
  error?: string
  more?: FileExplorerDirMore
  operationOwner?: FileExplorerOperationOwner
  outsideProject?: true
}

export type BreadcrumbVisibleRow =
  | { kind: 'node'; node: TreeNode; parentPath: string }
  | { kind: 'empty'; dirPath: string; depth: number }
  | { kind: 'error'; dirPath: string; depth: number; message: string }
  | { kind: 'load-more'; dirPath: string; depth: number }

function isCombinedDiffFile(file: Pick<OpenFile, 'mode' | 'diffSource'>): boolean {
  return (
    file.mode === 'diff' &&
    (file.diffSource === 'combined-all' ||
      file.diffSource === 'combined-uncommitted' ||
      file.diffSource === 'combined-branch' ||
      file.diffSource === 'combined-commit' ||
      file.diffSource === 'combined-ref-worktree')
  )
}

/** Virtual tabs, untitled buffers, combined diffs, and outside-project tabs (without support) do not show breadcrumb pickers. */
export function isBreadcrumbEligibleFile(
  file: Pick<
    OpenFile,
    | 'filePath'
    | 'relativePath'
    | 'worktreeId'
    | 'mode'
    | 'diffSource'
    | 'isUntitled'
    | 'externalSshTargetId'
    | 'terminalArtifactGrantId'
    | 'readOnly'
    | 'liveTail'
    | 'runtimeEnvironmentId'
  >,
  options: { allowOutsideProjectPath?: boolean } = {}
): boolean {
  if (isVirtualEditorFile(file)) {
    return false
  }
  if (file.mode === 'conflict-review' || file.isUntitled === true) {
    return false
  }
  if (file.worktreeId === FLOATING_TERMINAL_WORKTREE_ID || isClientLocalReadOnlyTab(file)) {
    return false
  }
  if (file.externalSshTargetId !== undefined) {
    return false
  }
  if (file.terminalArtifactGrantId !== undefined && options.allowOutsideProjectPath !== true) {
    return false
  }
  // Files opened outside the project (including via escaping in-project symlinks) store absolute relativePath.
  if (
    (file.relativePath === file.filePath || isRuntimePathAbsolute(file.relativePath)) &&
    options.allowOutsideProjectPath !== true
  ) {
    return false
  }
  return !isCombinedDiffFile(file)
}

/** Builds workspace-relative breadcrumb segments, or null when the file lies outside `worktreePath`. */
export function buildBreadcrumbSegments(
  worktreePath: string | null,
  filePath: string
): BreadcrumbSegment[] | null {
  if (!worktreePath) {
    return null
  }
  const relativePath = getRelativePathInsideRoot(filePath, worktreePath)
  if (!relativePath) {
    return null
  }
  const parts = splitPathSegments(relativePath, worktreePath)
  if (parts.length === 0) {
    return null
  }
  const segments: BreadcrumbSegment[] = []
  let currentDir = worktreePath
  for (let index = 0; index < parts.length; index++) {
    const name = parts[index]
    const nextPath = joinPath(currentDir, name)
    segments.push({
      name,
      path: nextPath,
      parentDirPath: currentDir,
      isFile: index === parts.length - 1
    })
    currentDir = nextPath
  }
  return segments
}

/** Extracts any display suffix appended to the file name (e.g. ` (diff)`, ` (preview)`, ` (abc1234)`). */
export function getBreadcrumbFileSuffix(
  file: OpenFile,
  fileName: string,
  t: Translate = translate
): string {
  const displayLabel = getEditorDisplayLabel(file, 'fileName', t)
  if (displayLabel.startsWith(fileName) && displayLabel.length > fileName.length) {
    return displayLabel.slice(fileName.length)
  }
  return ''
}

export function filterBreadcrumbDirEntries(
  entries: readonly DirEntry[],
  dirPath: string,
  activeSegmentPath: string
): DirEntry[] {
  const normalizedActive = normalizeRuntimePathForComparison(activeSegmentPath)
  return entries.filter((entry) => {
    if (shouldIncludeFileExplorerEntry(entry)) {
      return true
    }
    return normalizeRuntimePathForComparison(joinPath(dirPath, entry.name)) === normalizedActive
  })
}

export function breadcrumbEntriesToTreeNodes(
  entries: readonly DirEntry[],
  dirPath: string,
  depth: number,
  worktreePath: string | null,
  operationOwner: FileExplorerOperationOwner,
  activeSegmentPath: string,
  outsideProject = false
): TreeNode[] {
  return filterBreadcrumbDirEntries(entries, dirPath, activeSegmentPath).map((entry) => {
    const path = joinPath(dirPath, entry.name)
    const node: TreeNode = {
      name: entry.name,
      path,
      relativePath: getRelativePathInsideRoot(path, worktreePath) ?? entry.name,
      isDirectory: entry.isDirectory,
      isSymlink: entry.isSymlink,
      depth: depth + 1,
      operationOwner
    }
    if (outsideProject) {
      node.outsideProject = true
    }
    return node
  })
}

export function flattenBreadcrumbTree(
  rootDirPath: string,
  dirCache: Readonly<Record<string, BreadcrumbTreeDirState>>,
  expandedDirs: ReadonlySet<string>
): BreadcrumbVisibleRow[] {
  const rows: BreadcrumbVisibleRow[] = []
  const visited = new Set<string>()

  const appendDir = (dirPath: string, depth: number): void => {
    const normalizedDir = normalizeRuntimePathForComparison(dirPath)
    if (visited.has(normalizedDir)) {
      return
    }
    visited.add(normalizedDir)

    const dirState = dirCache[dirPath]
    if (!dirState) {
      return
    }
    if (dirState.error && dirState.children.length === 0) {
      rows.push({ kind: 'error', dirPath, depth, message: dirState.error })
      return
    }
    if (!dirState.loading && dirState.children.length === 0) {
      rows.push({ kind: 'empty', dirPath, depth })
      return
    }
    for (const node of dirState.children) {
      rows.push({ kind: 'node', node, parentPath: dirPath })
      if (node.isDirectory && expandedDirs.has(node.path)) {
        appendDir(node.path, node.depth + 1)
      }
    }
    if (dirState.more) {
      rows.push({ kind: 'load-more', dirPath, depth })
    }
  }

  appendDir(rootDirPath, 0)
  return rows
}

export function findBreadcrumbRowIndexByPath(
  rows: readonly BreadcrumbVisibleRow[],
  targetPath: string | null
): number {
  if (!targetPath) {
    return -1
  }
  const normalizedTarget = normalizeRuntimePathForComparison(targetPath)
  return rows.findIndex(
    (row) =>
      row.kind === 'node' && normalizeRuntimePathForComparison(row.node.path) === normalizedTarget
  )
}

export function mergeUniqueBreadcrumbNodes(
  existing: readonly TreeNode[],
  incoming: readonly TreeNode[]
): TreeNode[] {
  const seen = new Set(existing.map((node) => node.path))
  const merged = [...existing]
  for (const node of incoming) {
    if (!seen.has(node.path)) {
      seen.add(node.path)
      merged.push(node)
    }
  }
  return merged
}

export function markBreadcrumbSymlinkAsDirectory(
  cache: Readonly<Record<string, BreadcrumbTreeDirState>>,
  targetPath: string
): Record<string, BreadcrumbTreeDirState> {
  const next: Record<string, BreadcrumbTreeDirState> = {}
  for (const [dirPath, dirState] of Object.entries(cache)) {
    next[dirPath] = {
      ...dirState,
      children: dirState.children.map((child) =>
        child.path === targetPath && !child.isDirectory
          ? { ...child, isDirectory: true, isDirectoryFromOpenedLink: child.isSymlink === true }
          : child
      )
    }
  }
  return next
}
