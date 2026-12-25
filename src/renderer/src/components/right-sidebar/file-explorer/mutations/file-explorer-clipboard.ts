import { useSyncExternalStore } from 'react'
import { dirname } from '@/lib/path'
import { isPathInsideOrEqual } from '../../../../../../shared/file-access/cross-platform-path'
import type { TreeNode } from '../tree/file-explorer-types'

/** Explorer Cut/Copy marks, kept in the renderer like VS Code's explorer clipboard. */
export type FileExplorerClipboard = {
  worktreeId: string
  /** Serialized host owner at mark time; the same id on another host must not paste. */
  ownerKey: string
  nodes: TreeNode[]
  cut: boolean
  /** Win32 GetClipboardSequenceNumber recorded at mark time so a newer Windows Copy overrides stale marks. */
  osClipboardSequence?: Promise<number | null>
}

let clipboard: FileExplorerClipboard | null = null
const listeners = new Set<() => void>()

export function getFileExplorerClipboard(): FileExplorerClipboard | null {
  return clipboard
}

export function setFileExplorerClipboard(next: FileExplorerClipboard | null): void {
  clipboard = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useFileExplorerClipboard(): FileExplorerClipboard | null {
  return useSyncExternalStore(subscribe, getFileExplorerClipboard)
}

/** Selected nodes nested under another selected node move or copy with it. */
export function getTopLevelFileExplorerNodes(
  nodes: readonly TreeNode[],
  isInside: (rootPath: string, candidatePath: string) => boolean
): TreeNode[] {
  return nodes.filter(
    (node) => !nodes.some((other) => other !== node && isInside(other.path, node.path))
  )
}

export type FileExplorerPasteTarget = { source: TreeNode; destDir: string }

export function resolveFileExplorerPasteDir(node: TreeNode | null, rootDir: string): string {
  return node ? (node.isDirectory ? node.path : dirname(node.path)) : rootDir
}

/**
 * VS Code paste targets: into `node` when a folder, beside it when a file, into `rootDir` when null; a source
 * pasted onto itself lands beside itself. Null when a destination lies inside its source.
 */
export function resolveFileExplorerPasteTargets(
  sources: readonly TreeNode[],
  node: TreeNode | null,
  rootDir: string
): FileExplorerPasteTarget[] | null {
  const nodeDir = resolveFileExplorerPasteDir(node, rootDir)
  const targets: FileExplorerPasteTarget[] = []
  for (const source of sources) {
    const destDir = node?.path === source.path ? dirname(source.path) : nodeDir
    if (isPathInsideOrEqual(source.path, destDir)) {
      return null
    }
    targets.push({ source, destDir })
  }
  return targets
}

/** After a Cut paste, only the marks whose move failed stay, so Paste can retry them. */
export function keepFailedFileExplorerCutMarks(
  marks: FileExplorerClipboard,
  failed: readonly TreeNode[]
): void {
  if (getFileExplorerClipboard() !== marks) {
    return
  }
  setFileExplorerClipboard(failed.length > 0 ? { ...marks, nodes: [...failed] } : null)
}
