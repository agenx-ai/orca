import { toast } from 'sonner'
import type { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { SearchReplaceStaleError } from './search-replace-target'

type Translate = ReturnType<typeof useTranslate>

export function describeSearchReplaceError(err: unknown, t: Translate): string {
  if (err instanceof SearchReplaceStaleError) {
    switch (err.reason) {
      case 'route':
        return t(
          'fileSearch.replace.staleRoute',
          'The workspace host changed since the search. Search again.'
        )
      case 'became-dirty':
        return t(
          'fileSearch.replace.staleDirty',
          'The file has unsaved changes since the search. Search again.'
        )
      case 'changed':
        return t(
          'fileSearch.replace.staleChanged',
          'The file changed since the search. Search again.'
        )
    }
  }
  return (
    readIpcErrorDetail(err) ??
    t('fileSearch.replace.failed', 'Replace failed: {{error}}', { error: String(err) })
  )
}

export type ReplaceTally = {
  replaced: number
  skipped: number
  invalidPattern: boolean
  failures: { path: string; message: string }[]
}

export function reportReplace(tally: ReplaceTally, t: Translate): void {
  const { replaced, skipped, failures } = tally
  if (failures.length === 1 && replaced === 0) {
    toast.error(failures[0].message)
  } else if (failures.length > 0) {
    toast.error(
      t('fileSearch.replace.failedFiles', 'Replace failed in {{count}} files.', {
        count: failures.length
      }),
      {
        description: failures
          .slice(0, 5)
          .map((failure) => `${failure.path}: ${failure.message}`)
          .join('\n')
      }
    )
  } else if (tally.invalidPattern) {
    toast.warning(
      t(
        'fileSearch.replace.invalidPattern',
        "Nothing was replaced: this regular expression can't be used for replacing."
      )
    )
  } else if (replaced === 0) {
    toast.warning(
      t(
        'fileSearch.replace.nothing',
        'Nothing was replaced. The matches changed since the search; search again.'
      )
    )
  } else if (skipped > 0) {
    toast.warning(
      t(
        'fileSearch.replace.skipped',
        'Replaced {{count}} occurrences. {{skipped}} changed since the search and were skipped; search again.',
        { count: replaced, skipped }
      )
    )
  }
}
