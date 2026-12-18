import React, { Suspense, useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { basename, dirname } from '@/lib/path'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { useTranslate } from '@/i18n/use-translate'
import { planSearchReplace, type SearchReplacePlan } from './search-replace-apply'
import { lineAfterSearchReplace } from './search-replace-edits'
import { describeSearchReplaceError } from './search-replace-report'
import type { FileSearchReplaceModel } from './use-file-search-replace'

const DiffViewer = lazy(() => import('@/components/editor/diff/monaco-view/DiffViewer'))

type PreviewState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; plan: SearchReplacePlan }

const PREVIEW_VIEW_ID = 'search-replace-preview'

function previewModelKey(filePath: string): string {
  return `search-replace-preview:${filePath}`
}

/** VS Code's replace preview: the file as it is on the left, after replacing on the right; confirm applies exactly this plan. */
export function SearchReplacePreviewDialog({
  target,
  options,
  replace,
  onClose,
  onConfirm
}: FileSearchReplaceModel['preview']): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<PreviewState>({ kind: 'loading' })
  const [revision, setRevision] = useState(0)
  const [applying, setApplying] = useState(false)

  useEffect(() => {
    if (!target) {
      return
    }
    let cancelled = false
    setState({ kind: 'loading' })
    void planSearchReplace(target.file, target.matches, options, replace)
      .then((plan) => {
        if (cancelled) {
          return
        }
        setState(
          plan
            ? { kind: 'ready', plan }
            : {
                kind: 'error',
                message: t('fileSearch.replace.previewBinary', 'Binary files have no preview.')
              }
        )
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ kind: 'error', message: describeSearchReplaceError(err, t) })
        }
      })
    return () => {
      cancelled = true
    }
  }, [target, options, replace, t, revision])

  // Reveal the clicked match on the preview's modified side.
  const readyPlan = state.kind === 'ready' ? state.plan : null
  useEffect(() => {
    if (!target || !readyPlan || target.focusLine === null) {
      return
    }
    const reveal = {
      filePath: target.file.filePath,
      fileId: previewModelKey(target.file.filePath),
      viewStateId: PREVIEW_VIEW_ID,
      line: lineAfterSearchReplace(readyPlan.edits, target.focusLine),
      column: 1,
      matchLength: 0,
      inDiff: true as const
    }
    useAppStore.getState().setPendingEditorReveal(reveal)
    return () => {
      if (useAppStore.getState().pendingEditorReveal === reveal) {
        useAppStore.getState().setPendingEditorReveal(null)
      }
    }
  }, [target, readyPlan])

  const confirmPlan = (plan: SearchReplacePlan): void => {
    setApplying(true)
    void onConfirm(plan).then((done) => {
      setApplying(false)
      if (!done) {
        setRevision((value) => value + 1)
      }
    })
  }

  const name = target ? basename(target.file.relativePath) : ''
  const parent = target ? dirname(target.file.relativePath) : '.'
  const loading = (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 size-4 animate-spin" />
      {t('fileSearch.replace.previewLoading', 'Loading preview...')}
    </div>
  )

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        surface="panel"
        className="flex h-[80vh] w-[90vw] max-w-5xl flex-col overflow-hidden sm:max-w-5xl"
      >
        <div className="border-b border-border p-4">
          <DialogHeader>
            <DialogTitle>
              {t('fileSearch.replace.previewTitle', '{{name}} ↔ {{name}} (Replace Preview)', {
                name
              })}
            </DialogTitle>
            <DialogDescription>{parent === '.' ? '' : parent}</DialogDescription>
          </DialogHeader>
        </div>
        <div className="min-h-0 flex-1">
          {state.kind === 'loading' || !target ? (
            loading
          ) : state.kind === 'error' ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
              {state.message}
            </div>
          ) : (
            <Suspense fallback={loading}>
              <div className="flex h-full min-h-0 flex-col">
                <DiffViewer
                  modelKey={previewModelKey(target.file.filePath)}
                  modelOwnerKey={previewModelKey(target.file.filePath)}
                  viewStateId={PREVIEW_VIEW_ID}
                  originalContent={state.plan.original}
                  modifiedContent={state.plan.content}
                  language={detectLanguage(target.file.relativePath)}
                  filePath={target.file.filePath}
                  relativePath={target.file.relativePath}
                  sideBySide
                />
              </div>
            </Suspense>
          )}
        </div>
        <DialogFooter variant="bar">
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            {t('fileSearch.replace.previewClose', 'Close')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={state.kind !== 'ready' || state.plan.edits.length === 0 || applying}
            onClick={() => state.kind === 'ready' && confirmPlan(state.plan)}
          >
            {t('fileSearch.replace.file', 'Replace All in File')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
