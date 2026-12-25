import type {
  DiffLineCounts,
  LargeDiffRenderLimit
} from '../../../../../../shared/source-control/diff/large-diff-render-limit'
import type { GitDiffResult } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import { shouldPruneLargeDiffContent } from '../../diff/large-files/large-diff-section-content'

// Null diff results already imply clean state: dirty can only come from a mounted, loaded editor.
export function shouldRequestCombinedDiffSectionLoad(
  section: Pick<DiffSection, 'diffResult' | 'error'> | undefined,
  isLoading: boolean
): boolean {
  return Boolean(section && section.diffResult === null && !section.error && !isLoading)
}

/** Typed text with no copy on disk, or a refused save the user has not settled; a reload would drop either. */
export function hasUnsavedEdit(section: DiffSection | undefined): boolean {
  return Boolean(section?.dirty || section?.saveConflict)
}

type ReloadedDiffSectionContent = Pick<
  DiffSection,
  'diffResult' | 'error' | 'largeDiffRenderLimit' | 'originalContent' | 'modifiedContent'
>

type LimitedDiffRenderLimit = Extract<LargeDiffRenderLimit, { limited: true }>

function isSameDiffLineCounts(
  current: DiffLineCounts | null,
  next: DiffLineCounts | null
): boolean {
  if (!current || !next) {
    return current === next
  }
  return current.original === next.original && current.modified === next.modified
}

function isSameLineCountMinimums(
  current: LimitedDiffRenderLimit,
  next: LimitedDiffRenderLimit
): boolean {
  return (
    (current.lineCountsAreMinimum?.original ?? false) ===
      (next.lineCountsAreMinimum?.original ?? false) &&
    (current.lineCountsAreMinimum?.modified ?? false) ===
      (next.lineCountsAreMinimum?.modified ?? false)
  )
}

/** Skip identical text refetches after watcher events to avoid unnecessary Monaco model swaps and row measurement. */
export function isUnchangedDiffSectionReload(
  current: ReloadedDiffSectionContent,
  next: ReloadedDiffSectionContent
): boolean {
  if (current.error !== next.error) {
    return false
  }
  // Only text diffs compare by content; binary/image results carry data this can't see.
  if (current.diffResult?.kind !== 'text' || next.diffResult?.kind !== 'text') {
    return false
  }
  const currentLimit = current.largeDiffRenderLimit
  const nextLimit = next.largeDiffRenderLimit
  if ((currentLimit?.limited ?? false) !== (nextLimit?.limited ?? false)) {
    return false
  }
  // Limited sections prune text to empty strings; render-limit metadata is their only visible change signal.
  if (currentLimit?.limited === true && nextLimit?.limited === true) {
    return (
      currentLimit.reason === nextLimit.reason &&
      currentLimit.characterCount === nextLimit.characterCount &&
      currentLimit.limits.maxLinesPerSide === nextLimit.limits.maxLinesPerSide &&
      currentLimit.limits.maxCombinedCharacters === nextLimit.limits.maxCombinedCharacters &&
      isSameDiffLineCounts(currentLimit.lineCounts, nextLimit.lineCounts) &&
      isSameLineCountMinimums(currentLimit, nextLimit)
    )
  }
  return (
    current.originalContent === next.originalContent &&
    current.modifiedContent === next.modifiedContent &&
    current.diffResult.modifiedUtf8DiskSignature === next.diffResult.modifiedUtf8DiskSignature &&
    Boolean(current.diffResult.originalMissing) === Boolean(next.diffResult.originalMissing) &&
    Boolean(current.diffResult.originalConversionFailed) ===
      Boolean(next.diffResult.originalConversionFailed)
  )
}

/**
 * A dirty section with `result`'s original side (the index, for an unstaged diff), keeping its
 * draft; the same section when that side is unchanged or not shown as text.
 */
export function withReloadedOriginalSide(section: DiffSection, result: GitDiffResult): DiffSection {
  if (
    result.kind !== 'text' ||
    result.largeDiffRenderLimit?.limited ||
    section.diffResult?.kind !== 'text' ||
    shouldPruneLargeDiffContent(section.largeDiffRenderLimit)
  ) {
    return section
  }
  const sameContent = result.originalContent === section.originalContent
  const sameMissing =
    Boolean(result.originalMissing) === Boolean(section.diffResult.originalMissing)
  const sameConversionFailed =
    Boolean(result.originalConversionFailed) ===
    Boolean(section.diffResult.originalConversionFailed)
  if (sameContent && sameMissing && sameConversionFailed) {
    return section
  }
  const { originalContent, originalMissing, originalConversionFailed } = result
  const nextDiffResult = { ...section.diffResult, originalContent }
  if (originalMissing) {
    nextDiffResult.originalMissing = true
  } else {
    delete nextDiffResult.originalMissing
  }
  if (originalConversionFailed) {
    nextDiffResult.originalConversionFailed = true
  } else {
    delete nextDiffResult.originalConversionFailed
  }
  return { ...section, originalContent, diffResult: nextDiffResult }
}
