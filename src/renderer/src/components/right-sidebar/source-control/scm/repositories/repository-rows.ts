import type { ScmRepoSort } from '@/lib/source-control/scm-view/scm-layout-persistence'
import type { ScmSelectMode } from '@/lib/source-control/scm-view/scm-view-store'
import { FOLDER_ROOT_REPO_PATH } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ScmRepo } from '../repos/scm-repo-types'

export type RepositoryRepoRow = {
  kind: 'repo'
  key: string
  repo: ScmRepo
  depth: number
  expandable: boolean
  expanded: boolean
  /** Shortened parent folder shown beside the name, only when another repository has the same name. */
  description: string | null
}

/** A submodule declared in its parent's .gitmodules without a checkout; not a repository yet. */
export type RepositoryUninitializedRow = {
  kind: 'uninitialized'
  key: string
  parentKey: string
  name: string
  relativePath: string
  depth: number
}

export type RepositoryRow = RepositoryRepoRow | RepositoryUninitializedRow

type Node = {
  name: string
  path: string
  discovery: number
  repo: ScmRepo | null
  relativePath: string
}

function comparablePath(path: string): string {
  return path.replaceAll('\\', '/')
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
}

function compareNodes(sort: ScmRepoSort, left: Node, right: Node): number {
  const rootFirst =
    Number(right.repo?.nested?.relativePath === FOLDER_ROOT_REPO_PATH) -
    Number(left.repo?.nested?.relativePath === FOLDER_ROOT_REPO_PATH)
  if (rootFirst !== 0) {
    return rootFirst
  }
  const primary =
    sort === 'name'
      ? compareText(left.name, right.name) || compareText(left.path, right.path)
      : sort === 'path'
        ? compareText(left.path, right.path)
        : 0
  return primary || left.discovery - right.discovery
}

function baseName(relativePath: string): string {
  return relativePath.slice(relativePath.lastIndexOf('/') + 1)
}

function repoNode(repo: ScmRepo): Node {
  return {
    name: repo.name,
    path: comparablePath(repo.worktreePath),
    discovery: repo.discoveryIndex,
    repo,
    relativePath: repo.nested?.relativePath ?? repo.worktreePath
  }
}

/** Uninitialized submodules sort after the parent's checked-out children in discovery order. */
function uninitializedNodes(parent: ScmRepo): Node[] {
  const parentRelative = parent.nested?.relativePath
  const declared = parent.nested?.uninitializedSubmodules ?? []
  if (parentRelative === undefined) {
    return []
  }
  const prefixLength = parentRelative === FOLDER_ROOT_REPO_PATH ? 0 : parentRelative.length + 1
  return declared.map((relativePath, index) => ({
    name: baseName(relativePath),
    path: `${comparablePath(parent.worktreePath)}/${relativePath.slice(prefixLength)}`,
    discovery: Number.MAX_SAFE_INTEGER - declared.length + index,
    repo: null,
    relativePath
  }))
}

const PARENT_SEGMENTS_SHOWN = 2

/**
 * The folder holding the repository, as VS Code describes same-named repositories: relative to the
 * scanned folder for scanned repos, otherwise the last folders of the absolute path.
 */
export function repositoryDescription(repo: Pick<ScmRepo, 'nested' | 'worktreePath'>): string {
  const relative = repo.nested?.relativePath
  if (relative !== undefined && relative.includes('/')) {
    return relative.slice(0, relative.lastIndexOf('/'))
  }
  const segments = comparablePath(repo.worktreePath).split('/').filter(Boolean).slice(0, -1)
  if (relative !== undefined) {
    // A repository directly in the scanned folder: name the folder itself.
    return segments.at(-1) ?? ''
  }
  const shown = segments.slice(-PARENT_SEGMENTS_SHOWN).join('/')
  return segments.length > PARENT_SEGMENTS_SHOWN ? `…/${shown}` : shown
}

/** Names listed more than once; those rows get a description, as VS Code does. */
function duplicateNames(repos: readonly ScmRepo[]): Set<string> {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const repo of repos) {
    if (seen.has(repo.name)) {
      duplicates.add(repo.name)
    }
    seen.add(repo.name)
  }
  return duplicates
}

/**
 * Visible rows in display order: submodules and nested worktrees under their parent, each level
 * sorted by `sort`; a collapsed parent hides its subtree. A child whose parent is not listed is a
 * root row. A parent whose children are all uninitialized submodules starts collapsed; manual
 * expansion (`true`) or collapse (`false`) in `expandedOverrides` wins.
 */
export function buildRepositoryRows(
  repos: readonly ScmRepo[],
  sort: ScmRepoSort,
  expandedOverrides: Readonly<Record<string, boolean>>
): RepositoryRow[] {
  const listed = new Set(repos.map((repo) => repo.key))
  const childrenOf = new Map<string, ScmRepo[]>()
  const roots: ScmRepo[] = []
  for (const repo of repos) {
    if (repo.parentKey !== null && listed.has(repo.parentKey) && repo.parentKey !== repo.key) {
      const siblings = childrenOf.get(repo.parentKey) ?? []
      siblings.push(repo)
      childrenOf.set(repo.parentKey, siblings)
    } else {
      roots.push(repo)
    }
  }
  const duplicates = duplicateNames(repos)
  const rows: RepositoryRow[] = []
  const visit = (nodes: Node[], depth: number, parentKey: string | null): void => {
    for (const node of nodes.sort((left, right) => compareNodes(sort, left, right))) {
      const repo = node.repo
      if (!repo) {
        rows.push({
          kind: 'uninitialized',
          key: `${parentKey}\0${node.relativePath}`,
          parentKey: parentKey ?? '',
          name: node.name,
          relativePath: node.relativePath,
          depth
        })
        continue
      }
      const checkedOutChildren = childrenOf.get(repo.key) ?? []
      const children = [...checkedOutChildren.map(repoNode), ...uninitializedNodes(repo)]
      const expanded =
        expandedOverrides[repo.key] ?? (children.length === 0 || checkedOutChildren.length > 0)
      rows.push({
        kind: 'repo',
        key: repo.key,
        repo,
        depth,
        expandable: children.length > 0,
        expanded,
        description: duplicates.has(repo.name) ? repositoryDescription(repo) : null
      })
      if (expanded && children.length > 0) {
        visit(children, depth + 1, repo.key)
      }
    }
  }
  visit(roots.map(repoNode), 0, null)
  return rows
}

export type RepositoryKeyResult =
  | { kind: 'focus'; index: number; select: ScmSelectMode | null }
  | { kind: 'select'; mode: ScmSelectMode }
  | { kind: 'expand'; expanded: boolean }
  | null

/**
 * Tree keyboard model over the focusable (repository) rows: arrows and Home/End move focus,
 * Shift extends the selection, Space/Enter select (Ctrl/Cmd toggles), Right/Left expand, collapse
 * or step to the parent.
 */
export function repositoryRowKey(
  key: string,
  modifiers: { shift: boolean; primary: boolean },
  rows: readonly RepositoryRepoRow[],
  index: number
): RepositoryKeyResult {
  const last = rows.length - 1
  const move = (next: number): RepositoryKeyResult => ({
    kind: 'focus',
    index: Math.max(0, Math.min(last, next)),
    select: modifiers.shift ? 'range' : null
  })
  const row = rows[index]
  if (!row) {
    return null
  }
  switch (key) {
    case 'ArrowDown':
      return move(index + 1)
    case 'ArrowUp':
      return move(index - 1)
    case 'Home':
      return move(0)
    case 'End':
      return move(last)
    case ' ':
    case 'Enter':
      return {
        kind: 'select',
        mode: modifiers.primary ? 'toggle' : modifiers.shift ? 'range' : 'single'
      }
    case 'ArrowRight':
      if (row.expandable && !row.expanded) {
        return { kind: 'expand', expanded: true }
      }
      // Only a focusable child: uninitialized submodules are not in `rows`.
      return row.expandable && (rows[index + 1]?.depth ?? -1) > row.depth ? move(index + 1) : null
    case 'ArrowLeft': {
      if (row.expandable && row.expanded) {
        return { kind: 'expand', expanded: false }
      }
      const parent = rows.findLastIndex(
        (candidate, candidateIndex) => candidateIndex < index && candidate.depth < row.depth
      )
      return parent === -1 ? null : { kind: 'focus', index: parent, select: null }
    }
    default:
      return null
  }
}

/** Click modifiers: Ctrl/Cmd toggles, Shift selects a range, a plain click selects one. */
export function repositoryClickMode(
  event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  isMac: boolean
): ScmSelectMode {
  if (isMac ? event.metaKey : event.ctrlKey) {
    return 'toggle'
  }
  return event.shiftKey ? 'range' : 'single'
}
