import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import type {
  SearchFileResult,
  SearchMatch,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import {
  applySearchReplacePlan,
  planSearchReplace,
  type SearchReplacePlan
} from './search-replace-apply'
import { SearchReplaceStaleError, type SearchReplaceFile } from './search-replace-target'
import {
  describeSearchReplaceError,
  reportReplace,
  type ReplaceTally
} from './search-replace-report'
import { sameBatchInputs } from './file-search-request-snapshot'
import type { FileSearchBatchInputs } from '@/store/slices/editor/types/file-search-worktree-state'
import {
  replacementForSearchMatch,
  type TextReplaceOptions,
  type TextSearchOptions
} from './search-replace-text'

/** The results a replace acts on, with the inputs and route that produced them. */
export type FileSearchReplaceBatch = {
  results: SearchResult
  owner: FileSearchResultOwner
  options: TextSearchOptions
}

export type SearchReplacePreviewTarget = {
  file: SearchReplaceFile
  matches: readonly SearchMatch[]
  /** The clicked match's line, revealed in the preview. */
  focusLine: number | null
}

export type FileSearchReplaceModel = {
  active: boolean
  /** False while searching or once the inputs differ from the results' batch. */
  enabled: boolean
  /** Clicking a result opens the replace preview instead of the file (VS Code: replace shown). */
  previewOnOpen: boolean
  replacementFor: (match: SearchMatch) => string | null
  onReplaceMatch: (fileResult: SearchFileResult, match: SearchMatch) => void
  onReplaceFile: (fileResult: SearchFileResult) => void
  onReplaceAll: () => void
  preview: {
    target: SearchReplacePreviewTarget | null
    options: TextSearchOptions
    replace: TextReplaceOptions
    onClose: () => void
    /** False when the file changed since the preview, which then reloads. */
    onConfirm: (plan: SearchReplacePlan) => Promise<boolean>
  }
  openPreview: (fileResult: SearchFileResult, match: SearchMatch) => void
}

export function useFileSearchReplace({
  replaceOpen,
  loading,
  inputs,
  results,
  owner,
  resultInputs,
  replace,
  rerunSearch
}: {
  replaceOpen: boolean
  loading: boolean
  /** The fields as typed now. */
  inputs: FileSearchBatchInputs
  results: SearchResult | null
  owner: FileSearchResultOwner | null
  /** The inputs that produced `results`. */
  resultInputs: FileSearchBatchInputs | null
  replace: TextReplaceOptions
  rerunSearch: () => void
}): FileSearchReplaceModel {
  const inputsMatch = sameBatchInputs(resultInputs, inputs)
  const batch = useMemo<FileSearchReplaceBatch | null>(
    () =>
      results && owner && resultInputs
        ? {
            results,
            owner,
            options: {
              query: resultInputs.query,
              caseSensitive: resultInputs.caseSensitive,
              wholeWord: resultInputs.wholeWord,
              useRegex: resultInputs.useRegex
            }
          }
        : null,
    [owner, resultInputs, results]
  )
  const enabled = !loading && inputsMatch
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [previewTarget, setPreviewTarget] = useState<SearchReplacePreviewTarget | null>(null)
  const canReplace = replaceOpen && enabled && batch !== null

  // Every replace re-searches afterwards so the results drop what was replaced.
  const replaceListed = useCallback(
    async (activeBatch: FileSearchReplaceBatch, files: SearchFileResult[], only?: SearchMatch) => {
      const tally: ReplaceTally = { replaced: 0, skipped: 0, invalidPattern: false, failures: [] }
      // One file failing leaves the others to finish; failures are reported together.
      for (const fileResult of files) {
        const file = {
          owner: activeBatch.owner,
          filePath: fileResult.filePath,
          relativePath: fileResult.relativePath
        }
        try {
          const plan = await planSearchReplace(
            file,
            only ? [only] : fileResult.matches,
            activeBatch.options,
            replace
          )
          if (!plan) {
            continue
          }
          await applySearchReplacePlan(plan)
          tally.replaced += plan.edits.length
          tally.skipped += plan.skipped
          if (!tally.invalidPattern) {
            tally.invalidPattern = plan.invalidPattern
          }
        } catch (err) {
          tally.failures.push({
            path: fileResult.relativePath,
            message: describeSearchReplaceError(err, t)
          })
        }
      }
      reportReplace(tally, t)
      rerunSearch()
    },
    [replace, rerunSearch, t]
  )

  const onReplaceAll = useCallback(() => {
    if (!canReplace || !batch || batch.results.files.length === 0) {
      return
    }
    const { results } = batch
    const values = { count: results.totalMatches, files: results.files.length, value: replace.text }
    const description = replace.text
      ? t(
          'fileSearch.replace.allConfirmWith',
          "Replace {{count}} occurrences across {{files}} files with '{{value}}'?",
          values
        )
      : t(
          'fileSearch.replace.allConfirm',
          'Replace {{count}} occurrences across {{files}} files?',
          values
        )
    void confirm({
      title: t('fileSearch.replace.allTitle', 'Replace All'),
      description: results.truncated
        ? `${description} ${t(
            'fileSearch.replace.allTruncatedNote',
            'The results were truncated, so only the listed occurrences are replaced.'
          )}`
        : description,
      confirmLabel: t('fileSearch.replace.confirm', 'Replace')
    }).then((confirmed) => {
      if (confirmed) {
        void replaceListed(batch, results.files)
      }
    })
  }, [batch, canReplace, confirm, replace.text, replaceListed, t])

  const replacementFor = useCallback(
    (match: SearchMatch) =>
      batch ? replacementForSearchMatch(match, batch.options, replace) : null,
    [batch, replace]
  )

  const openPreview = useCallback(
    (fileResult: SearchFileResult, match: SearchMatch) => {
      if (!canReplace || !batch) {
        return
      }
      setPreviewTarget({
        file: {
          owner: batch.owner,
          filePath: fileResult.filePath,
          relativePath: fileResult.relativePath
        },
        matches: fileResult.matches,
        focusLine: match.line
      })
    },
    [batch, canReplace]
  )

  const onConfirm = useCallback(
    async (plan: SearchReplacePlan): Promise<boolean> => {
      try {
        await applySearchReplacePlan(plan)
      } catch (err) {
        if (err instanceof SearchReplaceStaleError && err.reason !== 'route') {
          toast.warning(
            t(
              'fileSearch.replace.previewStale',
              'The file changed since the preview. Review the refreshed preview and replace again.'
            )
          )
          return false
        }
        toast.error(describeSearchReplaceError(err, t))
        setPreviewTarget(null)
        rerunSearch()
        return true
      }
      setPreviewTarget(null)
      reportReplace(
        {
          replaced: plan.edits.length,
          skipped: plan.skipped,
          invalidPattern: plan.invalidPattern,
          failures: []
        },
        t
      )
      rerunSearch()
      return true
    },
    [rerunSearch, t]
  )

  return useMemo(
    () => ({
      active: replaceOpen,
      enabled: canReplace,
      previewOnOpen: canReplace,
      replacementFor,
      onReplaceMatch: (fileResult, match) => {
        if (canReplace && batch) {
          void replaceListed(batch, [fileResult], match)
        }
      },
      onReplaceFile: (fileResult) => {
        if (canReplace && batch) {
          void replaceListed(batch, [fileResult])
        }
      },
      onReplaceAll,
      preview: {
        target: previewTarget,
        options: batch?.options ?? EMPTY_OPTIONS,
        replace,
        onClose: () => setPreviewTarget(null),
        onConfirm
      },
      openPreview
    }),
    [
      batch,
      canReplace,
      onConfirm,
      onReplaceAll,
      openPreview,
      previewTarget,
      replace,
      replaceListed,
      replaceOpen,
      replacementFor
    ]
  )
}

const EMPTY_OPTIONS: TextSearchOptions = {
  query: '',
  caseSensitive: false,
  wholeWord: false,
  useRegex: false
}
