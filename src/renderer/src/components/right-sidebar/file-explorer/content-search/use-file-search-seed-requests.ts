import type React from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/store/index'

/** Runs a seeded query (Find in Folder, selection search) once and selects it; a focus request focuses the field. */
export function useFileSearchSeedRequests({
  activeWorktreeId,
  query,
  seedRequestId,
  focusRequestId,
  inputRef,
  executeSearch
}: {
  activeWorktreeId: string | null
  query: string
  seedRequestId: number | undefined
  focusRequestId: number | undefined
  inputRef: React.RefObject<HTMLInputElement | null>
  executeSearch: (query: string) => void
}): void {
  const consumeFileSearchSeedRequest = useAppStore((s) => s.consumeFileSearchSeedRequest)
  const seededInputSelectionRafRef = useRef<number | null>(null)

  const cancelSeededInputSelectionFrame = useCallback(() => {
    if (seededInputSelectionRafRef.current !== null) {
      cancelAnimationFrame(seededInputSelectionRafRef.current)
      seededInputSelectionRafRef.current = null
    }
  }, [])

  const scheduleSeededInputSelection = useCallback(() => {
    cancelSeededInputSelectionFrame()
    seededInputSelectionRafRef.current = requestAnimationFrame(() => {
      seededInputSelectionRafRef.current = null
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [cancelSeededInputSelectionFrame, inputRef])

  useEffect(() => {
    return () => {
      cancelSeededInputSelectionFrame()
    }
  }, [cancelSeededInputSelectionFrame])

  useEffect(() => {
    if (!activeWorktreeId || seedRequestId === undefined) {
      return
    }

    if (query.trim()) {
      executeSearch(query)
    }
    scheduleSeededInputSelection()
    consumeFileSearchSeedRequest(activeWorktreeId, seedRequestId)
  }, [
    activeWorktreeId,
    consumeFileSearchSeedRequest,
    executeSearch,
    query,
    seedRequestId,
    scheduleSeededInputSelection
  ])

  useEffect(() => {
    if (!activeWorktreeId || focusRequestId === undefined) {
      return
    }
    inputRef.current?.focus()
  }, [activeWorktreeId, focusRequestId, inputRef])
}
