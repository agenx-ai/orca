import { useCallback } from 'react'
import type React from 'react'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import type { CombinedDiffSectionLoadRegistry } from './combined-diff-section-load-registry'

export function useCombinedDiffDeferredSectionLoader({
  deferredLoadRequestsRef,
  loadSchedulerRef,
  sectionsRef,
  setSections
}: Pick<
  CombinedDiffSectionLoadRegistry,
  'deferredLoadRequestsRef' | 'loadSchedulerRef' | 'sectionsRef'
> & {
  setSections: React.Dispatch<React.SetStateAction<DiffSection[]>>
}): (index: number) => void {
  return useCallback(
    (index: number): void => {
      const section = sectionsRef.current[index]
      if (!section?.loadOnDemand) {
        return
      }
      deferredLoadRequestsRef.current.add(index)
      setSections((prev) =>
        prev.map((item, itemIndex) =>
          itemIndex === index ? { ...item, loadOnDemand: false, loading: true } : item
        )
      )
      loadSchedulerRef.current.request(index)
    },
    [deferredLoadRequestsRef, loadSchedulerRef, sectionsRef, setSections]
  )
}
