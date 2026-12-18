export const COMBINED_DIFF_INITIAL_SECTION_LOAD_COUNT = 6

export function getInitialCombinedDiffSectionLoadIndices({
  sectionCount,
  loadedIndices,
  maxCount = COMBINED_DIFF_INITIAL_SECTION_LOAD_COUNT
}: {
  sectionCount: number
  loadedIndices: ReadonlySet<number>
  maxCount?: number
}): number[] {
  const limit = Math.max(0, Math.min(sectionCount, maxCount))
  const indices: number[] = []

  for (let index = 0; index < limit; index += 1) {
    if (!loadedIndices.has(index)) {
      indices.push(index)
    }
  }

  return indices
}

export function queueInitialCombinedDiffSectionLoads({
  sections,
  loadedIndices,
  loadSection
}: {
  sections: readonly { collapsed?: boolean; loading?: boolean }[]
  loadedIndices: Set<number>
  loadSection: (index: number, options: { viewportOnly: boolean }) => void
}): void {
  for (let index = 0; index < sections.length; index += 1) {
    if (sections[index]?.loading && loadedIndices.has(index)) {
      loadedIndices.delete(index)
    }
  }
  const initialIndices = getInitialCombinedDiffSectionLoadIndices({
    sectionCount: sections.length,
    loadedIndices
  })
  for (const index of initialIndices) {
    if (!sections[index]?.collapsed) {
      loadSection(index, { viewportOnly: false })
    }
  }
}
