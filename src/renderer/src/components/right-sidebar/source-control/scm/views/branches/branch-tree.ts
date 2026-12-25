import type {
  GitBranchUpstream,
  GitHistoryItemRef
} from '../../../../../../../../shared/git/history/git-history-types'

export type BranchTreeNode =
  | { kind: 'folder'; path: string; name: string; children: BranchTreeNode[] }
  | { kind: 'branch'; branch: GitHistoryItemRef; label: string; current: boolean }

type FolderBuild = { folders: Map<string, FolderBuild>; branches: BranchTreeNode[] }

function toNodes(build: FolderBuild, prefix: string): BranchTreeNode[] {
  const folders = [...build.folders.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, child]): BranchTreeNode => ({
      kind: 'folder',
      path: `${prefix}${name}`,
      name,
      children: toNodes(child, `${prefix}${name}/`)
    }))
  return [...folders, ...build.branches]
}

/**
 * Branches as a `/` tree: the current branch pinned first under its full name, then folders (A–Z)
 * before the branches of each level, which keep the given order (most recent first).
 */
export function buildBranchTree(
  branches: readonly GitHistoryItemRef[],
  currentId: string | null
): BranchTreeNode[] {
  const root: FolderBuild = { folders: new Map(), branches: [] }
  let pinned: BranchTreeNode | null = null
  for (const branch of branches) {
    if (branch.id === currentId) {
      pinned = { kind: 'branch', branch, label: branch.name, current: true }
      continue
    }
    const segments = branch.name.split('/')
    const label = segments.pop() ?? branch.name
    let level = root
    for (const segment of segments) {
      let next = level.folders.get(segment)
      if (!next) {
        next = { folders: new Map(), branches: [] }
        level.folders.set(segment, next)
      }
      level = next
    }
    level.branches.push({ kind: 'branch', branch, label, current: false })
  }
  const nodes = toNodes(root, '')
  return pinned ? [pinned, ...nodes] : nodes
}

/** `N↓ M↑` against the upstream; null when level with it, gone or untracked. */
export function branchTrackingCounts(upstream: GitBranchUpstream | undefined): string | null {
  if (!upstream || upstream.gone || (upstream.ahead === 0 && upstream.behind === 0)) {
    return null
  }
  return `${upstream.behind}↓ ${upstream.ahead}↑`
}
