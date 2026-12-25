import { useEffect, useRef } from 'react'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import {
  createCombinedDiffLoadScheduler,
  type CombinedDiffLoadScheduler
} from './combined-diff-load-scheduler'

// Coalesce repeated rebase writes to the same path into one refetch window.
export const COMBINED_DIFF_SECTION_RELOAD_COALESCE_MS = 300

export function clearPendingSectionReloadTimers(timers: Map<number, number>): void {
  for (const timer of timers.values()) {
    window.clearTimeout(timer)
  }
  timers.clear()
}

/**
 * Reread a section in place. A dirty section rereads only with `keepDraft`, and then takes just
 * the new original side (the index, which partial staging moves) and keeps its draft.
 */
export type CombinedDiffSectionReload = (
  index: number,
  options?: { keepDraft?: boolean; pinnedIndexOid?: string }
) => void

// Share loader/retry/revalidation bookkeeping and callback refs that break the loader–retry cycle.
export type CombinedDiffSectionLoadRegistry = {
  generationRef: React.RefObject<number>
  deferredLoadRequestsRef: React.RefObject<Set<number>>
  loadSchedulerRef: React.RefObject<CombinedDiffLoadScheduler>
  loadSectionRef: React.RefObject<(index: number) => Promise<void>>
  loadedIndicesRef: React.RefObject<Set<number>>
  loadingIndicesRef: React.RefObject<Set<number>>
  pendingIndexOidReloadsRef: React.RefObject<Map<number, string>>
  reloadTimersRef: React.RefObject<Map<number, number>>
  renderedIndicesRef: React.RefObject<Set<number>>
  requestSectionReloadRef: React.RefObject<CombinedDiffSectionReload>
  /** Sections whose next load is the user's Retry. */
  retriedIndicesRef: React.RefObject<Set<number>>
  retrySectionRef: React.RefObject<(index: number) => void>
  sectionLoadTokensRef: React.RefObject<Map<number, number>>
  sectionsRef: React.RefObject<DiffSection[]>
  supersededLoadIndicesRef: React.RefObject<Set<number>>
}

export function useCombinedDiffSectionLoadRegistry(
  sections: DiffSection[]
): CombinedDiffSectionLoadRegistry {
  const loadedIndicesRef = useRef<Set<number>>(new Set())
  const loadingIndicesRef = useRef<Set<number>>(new Set())
  const deferredLoadRequestsRef = useRef<Set<number>>(new Set())
  // Status-triggered reloads target the index oid that triggered them; explicit reloads carry none.
  const pendingIndexOidReloadsRef = useRef<Map<number, string>>(new Map())
  const sectionsRef = useRef<DiffSection[]>([])
  const generationRef = useRef(0)
  // Per-section tokens keep sibling reloads from discarding unrelated in-flight loads.
  const sectionLoadTokensRef = useRef<Map<number, number>>(new Map())
  const renderedIndicesRef = useRef<Set<number>>(new Set())
  const reloadTimersRef = useRef<Map<number, number>>(new Map())
  // After one mid-flight invalidation discards a load, allow the next result to commit.
  const supersededLoadIndicesRef = useRef<Set<number>>(new Set())
  const loadSectionRef = useRef<(index: number) => Promise<void>>(async () => {})
  const retriedIndicesRef = useRef<Set<number>>(new Set())
  const retrySectionRef = useRef<(index: number) => void>(() => {})
  const requestSectionReloadRef = useRef<CombinedDiffSectionReload>(() => {})
  const loadSchedulerRef = useRef<ReturnType<typeof createCombinedDiffLoadScheduler>>(undefined!)
  loadSchedulerRef.current ??= createCombinedDiffLoadScheduler({
    loadSection: (index) => loadSectionRef.current(index),
    getRenderedIndices: () => renderedIndicesRef.current,
    isSectionExpanded: (index) => sectionsRef.current[index]?.collapsed === false
  })
  sectionsRef.current = sections

  useEffect(() => {
    // Reset revives the scheduler after Strict Mode’s cleanup replay.
    const scheduler = loadSchedulerRef.current
    const reloadTimers = reloadTimersRef.current
    scheduler.reset()
    return () => {
      clearPendingSectionReloadTimers(reloadTimers)
      scheduler.dispose()
    }
  }, [])

  return {
    generationRef,
    deferredLoadRequestsRef,
    loadSchedulerRef,
    loadSectionRef,
    loadedIndicesRef,
    loadingIndicesRef,
    pendingIndexOidReloadsRef,
    reloadTimersRef,
    renderedIndicesRef,
    requestSectionReloadRef,
    retriedIndicesRef,
    retrySectionRef,
    sectionLoadTokensRef,
    sectionsRef,
    supersededLoadIndicesRef
  }
}
