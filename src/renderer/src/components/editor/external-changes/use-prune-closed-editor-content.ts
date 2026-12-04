import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { DiffContent, FileContent } from '../loading/editor-panel-content-types'

function pruneClosedKeys(
  record: Record<string, number>,
  openIds: ReadonlySet<string>,
  requirePrevious?: ReadonlySet<string>
): void {
  for (const fileId of Object.keys(record)) {
    if (!openIds.has(fileId) && (!requirePrevious || requirePrevious.has(fileId))) {
      delete record[fileId]
    }
  }
}

export function usePruneClosedEditorContent(
  openFiles: OpenFile[],
  fileLoadRetryAttemptsRef: MutableRefObject<Record<string, number>>,
  fileReadGenerationRef: MutableRefObject<Record<string, number>>,
  diffReadGenerationRef: MutableRefObject<Record<string, number>>,
  setFileContents: Dispatch<SetStateAction<Record<string, FileContent>>>,
  setDiffContents: Dispatch<SetStateAction<Record<string, DiffContent>>>
): void {
  const previousOpenFileIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const openIds = new Set(openFiles.map((f) => f.id))
    pruneClosedKeys(fileLoadRetryAttemptsRef.current, openIds)
    // Conflict-review IDs can lack tabs; prune generations only when their tab closes.
    pruneClosedKeys(fileReadGenerationRef.current, openIds, previousOpenFileIdsRef.current)
    pruneClosedKeys(diffReadGenerationRef.current, openIds, previousOpenFileIdsRef.current)
    previousOpenFileIdsRef.current = openIds
    const keepOpen = <T>(prev: Record<string, T>) =>
      Object.fromEntries(Object.entries(prev).filter(([key]) => openIds.has(key)))
    setFileContents(keepOpen)
    setDiffContents(keepOpen)
  }, [
    diffReadGenerationRef,
    fileLoadRetryAttemptsRef,
    fileReadGenerationRef,
    openFiles,
    setDiffContents,
    setFileContents
  ])
}
