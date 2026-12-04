import type React from 'react'
import { useCallback, useEffect, useRef } from 'react'
import { useAppStore } from '@/store/index'
import {
  readFileSearchHistory,
  writeFileSearchHistory
} from '@/store/slices/editor/search/file-search-persistence'
import {
  recordSearchHistory,
  stepSearchHistoryBack,
  stepSearchHistoryForward
} from './search-history-navigation'

// VS Code records a query into history once its search has settled for 2s.
const HISTORY_RECORD_DELAY_MS = 2000

/** Query field keys: Escape clears, Enter searches, ↑/↓ browse history, ↓ past the newest enters the results. */
export function useFileSearchQueryKeys({
  worktreeId,
  query,
  inputRef,
  onClear,
  onSubmit,
  onHistoryValue,
  onFocusResults
}: {
  worktreeId: string | null
  query: string
  inputRef: React.RefObject<HTMLInputElement | null>
  onClear: () => void
  onSubmit: () => void
  onHistoryValue: (value: string) => void
  onFocusResults: () => boolean
}): { onKeyDown: (e: React.KeyboardEvent) => void; resetHistoryCursor: () => void } {
  const cursorRef = useRef<number | null>(null)
  const profileId = useAppStore((s) => s.activeOrcaProfileId)

  const record = useCallback(
    (value: string) => {
      if (worktreeId && value.trim()) {
        const scope = { profileId, worktreeId }
        writeFileSearchHistory(scope, recordSearchHistory(readFileSearchHistory(scope), value))
      }
    },
    [profileId, worktreeId]
  )

  useEffect(() => {
    cursorRef.current = null
  }, [worktreeId])

  useEffect(() => {
    if (cursorRef.current !== null || !query.trim()) {
      return
    }
    const timer = window.setTimeout(() => record(query), HISTORY_RECORD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [query, record])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing) {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        inputRef.current?.blur()
        cursorRef.current = null
        if (query) {
          onClear()
        }
        return
      }
      if (e.key === 'Enter') {
        record(query)
        onSubmit()
        return
      }
      const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
      if (!plain || !worktreeId || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) {
        return
      }
      e.preventDefault()
      const scope = { profileId, worktreeId }
      const history = readFileSearchHistory(scope)
      const step =
        e.key === 'ArrowUp'
          ? stepSearchHistoryBack(history, cursorRef.current, query)
          : stepSearchHistoryForward(history, cursorRef.current)
      if (step) {
        writeFileSearchHistory(scope, step.history)
        cursorRef.current = step.cursor
        onHistoryValue(step.value)
        return
      }
      if (e.key === 'ArrowDown' && onFocusResults()) {
        cursorRef.current = null
      }
    },
    [
      inputRef,
      onClear,
      onFocusResults,
      onHistoryValue,
      onSubmit,
      profileId,
      query,
      record,
      worktreeId
    ]
  )

  const resetHistoryCursor = useCallback(() => {
    cursorRef.current = null
  }, [])

  return { onKeyDown, resetHistoryCursor }
}
