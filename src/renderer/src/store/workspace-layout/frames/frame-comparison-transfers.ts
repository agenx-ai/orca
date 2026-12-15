import { retainedComparisonText } from '@/components/editor/loading/retained-comparison-reads'
import { comparisonProvenanceFromLayout } from '@/lib/editor/file-operations/editor-file-child-owner'
import type {
  FileComparison,
  FileComparisonSide,
  FileComparisonTransfer
} from '../../../../../shared/editor/views/editor-tab-view-types'
import {
  createComparisonView,
  createComparisonViews
} from '../../slices/editor/buffers/editor-comparison-views'
import { comparisonSourceOf } from '../../slices/editor/tabs/open-file-layout-view'
import type { OpenFile } from '../../slices/editor/types/open-file'
import type {
  FrameEditorDraftStoreState,
  ReturnedComparisonDraft
} from './frame-editor-draft-patch'
import type { LayoutFrameSlices } from './workspace-layout-frame-slices'

const bindComparisonSource = (source: FileComparisonSide): FileComparisonSide => ({
  ...source,
  operationProvenance: comparisonProvenanceFromLayout(source.operationProvenance)
})

function hydrateComparisonSide(
  side: OpenFile,
  live: FileComparisonTransfer['left'],
  addedDrafts: Record<string, string>
): void {
  if (live.draft !== undefined) {
    addedDrafts[side.id] = live.draft
    side.isDirty = true
  }
  side.lastKnownDiskSignature = live.lastKnownDiskSignature
  if (live.sourceLost !== undefined && side.comparisonView) {
    side.comparisonSourceLost = live.sourceLost
    side.comparisonView = { ...side.comparisonView, sourceLost: true }
    side.comparisonLostText = live.lostText
  }
}

type IncomingComparison = {
  comparison: FileComparison
  sequence: number
  sides: FileComparisonTransfer
}

export function frameComparisonFiles(
  built: LayoutFrameSlices,
  keptFiles: OpenFile[],
  heldFileIds: ReadonlySet<string>,
  droppedFileIds: string[],
  editorDrafts: FrameEditorDraftStoreState['editorDrafts']
) {
  const addedDrafts: Record<string, string> = {}
  const returnedDrafts: Record<string, ReturnedComparisonDraft> = {}
  const incoming = new Map<string, IncomingComparison>()
  const keptById = built.comparisonTransfers && new Map(keptFiles.map((file) => [file.id, file]))
  const addedFiles = built.openFiles.flatMap((file) => {
    const transfer = built.comparisonTransfers?.get(file.id)
    if (heldFileIds.has(file.id)) {
      const kept = keptById?.get(file.id)
      if (
        kept?.fileComparison &&
        transfer &&
        transfer.sequence > (kept.comparisonTransferSequence ?? 0)
      ) {
        incoming.set(file.id, { comparison: kept.fileComparison, ...transfer })
      }
      return []
    }
    const comparison = file.fileComparison
    if (!comparison) {
      return [file]
    }
    const fileComparison = {
      left: bindComparisonSource(comparison.left),
      right: bindComparisonSource(comparison.right)
    }
    const sides = createComparisonViews(file.id, fileComparison)
    for (const side of sides) {
      if (transfer) {
        const live = transfer.sides[side.comparisonView!.side]
        hydrateComparisonSide(side, live, addedDrafts)
        side.comparisonHandoffBase = {
          windowKey: transfer.sourceWindowKey,
          filePath: live.filePath,
          draft: live.draft,
          sourceLost: side.comparisonView?.sourceLost
        }
      }
    }
    return [{ ...file, fileComparison, comparisonTransferSequence: transfer?.sequence }, ...sides]
  })
  const kept =
    incoming.size === 0
      ? keptFiles
      : keptFiles
          .flatMap((file) => {
            const view = file.comparisonView
            const entry = view && incoming.get(view.comparisonId)
            if (!entry || !view) {
              return [file]
            }
            const live = entry.sides[view.side]
            const renamed = file.filePath !== live.filePath
            if (
              (renamed &&
                (live.handoffBase?.filePath !== file.filePath || live.handoffBase.sourceLost)) ||
              (!renamed && view.sourceLost && live.sourceLost === undefined) ||
              file.worktreeId !== live.worktreeId ||
              file.runtimeEnvironmentId !== live.runtimeEnvironmentId
            ) {
              return [file]
            }
            const localDraft = editorDrafts?.[file.id]
            const incomingDraft = live.draft
            const unchangedDraft =
              localDraft !== undefined && live.handoffBase?.draft === localDraft
            const returnedToBaseline =
              incomingDraft === undefined &&
              unchangedDraft &&
              !view.sourceLost &&
              live.sourceLost === undefined &&
              live.lastKnownDiskSignature !== undefined &&
              live.lastKnownDiskSignature === file.lastKnownDiskSignature
            const adoptsDraft =
              returnedToBaseline ||
              (incomingDraft !== undefined &&
                (unchangedDraft || (!file.isDirty && localDraft === undefined)))
            if (renamed || (live.sourceLost !== undefined && !view.sourceLost)) {
              const previousSource = entry.comparison[view.side]
              const source = renamed
                ? bindComparisonSource(comparisonSourceOf(live))
                : previousSource
              if (renamed) {
                entry.comparison = { ...entry.comparison, [view.side]: source }
              }
              // A renamed or lost side no longer belongs to the working buffer at the old path.
              const replacement = createComparisonView(view.comparisonId, view.side, source)
              if (!renamed) {
                replacement.operationProvenance = file.operationProvenance
              }
              replacement.comparisonHandoffBase = file.comparisonHandoffBase
              hydrateComparisonSide(
                replacement,
                {
                  ...live,
                  draft: adoptsDraft ? incomingDraft : localDraft,
                  lastKnownDiskSignature:
                    !adoptsDraft && localDraft !== undefined
                      ? file.lastKnownDiskSignature
                      : live.lastKnownDiskSignature
                },
                addedDrafts
              )
              if (live.sourceLost !== undefined) {
                replacement.comparisonLostText ??= retainedComparisonText(previousSource, file)
              }
              addedFiles.push(replacement)
              droppedFileIds.push(file.id)
              return []
            }
            if (adoptsDraft) {
              returnedDrafts[file.id] = {
                draft: incomingDraft,
                lastKnownDiskSignature: live.lastKnownDiskSignature
              }
            }
            return [
              view.sourceLost && live.lostText !== undefined
                ? { ...file, comparisonLostText: live.lostText }
                : file
            ]
          })
          .map((file) => {
            const transfer = incoming.get(file.id)
            if (!transfer) {
              return file
            }
            const { filePath, relativePath, language } = transfer.comparison.right
            return {
              ...file,
              ...(transfer.comparison !== file.fileComparison && {
                filePath,
                relativePath,
                language,
                fileComparison: transfer.comparison
              }),
              comparisonTransferSequence: transfer.sequence
            }
          })
  return { keptFiles: kept, addedFiles, addedDrafts, returnedDrafts }
}
