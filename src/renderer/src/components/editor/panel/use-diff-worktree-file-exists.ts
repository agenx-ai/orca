import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { runtimePathExists } from '@/runtime/files/metadata/runtime-file-metadata-client'
import type { OpenFile } from '@/store/slices/editor/types/open-file'

/**
 * Whether the working-tree file behind a commit or ref ↔ working tree diff exists, so Open File can
 * disable itself once that file is gone. Null while unknown or unverifiable.
 */
export function useDiffWorktreeFileExists(file: OpenFile | null): boolean | null {
  const fileId =
    file?.mode === 'diff' && (file.diffSource === 'commit' || file.diffSource === 'ref-worktree')
      ? file.id
      : null
  // Reopening a diff tab bumps its reload nonce, which also refreshes this check.
  const checkKey = fileId ? `${fileId}\0${file?.diffContentReloadNonce ?? 0}` : null
  const [result, setResult] = useState<{ key: string; exists: boolean | null } | null>(null)

  useEffect(() => {
    const live = fileId ? useAppStore.getState().openFiles.find((f) => f.id === fileId) : null
    if (!checkKey || !live) {
      return
    }
    let cancelled = false
    const worktreePath = live.filePath.slice(0, live.filePath.length - live.relativePath.length - 1)
    void (async () => {
      let exists: boolean | null = null
      try {
        const context = getEditorFileReadContext(useAppStore.getState(), live, worktreePath)
        exists = await runtimePathExists(context, live.filePath)
      } catch {
        exists = null
      }
      if (!cancelled) {
        setResult({ key: checkKey, exists })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [checkKey, fileId])

  return result && result.key === checkKey ? result.exists : null
}
