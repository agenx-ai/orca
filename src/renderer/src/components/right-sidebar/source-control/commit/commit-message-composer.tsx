import React, { useRef } from 'react'
import { RefreshCw, Sparkles, Square } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { readCommitMessageHistory } from '../scm/changes/commit-message-history'

type HistoryNavigation = { key: string | null; index: number; draft: string; entries: string[] }

/** VS Code's scm.viewPreviousCommit/viewNextCommit: caret at the very start/end, or forced with Alt. */
function navigateCommitHistory(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  historyKey: string,
  nav: HistoryNavigation,
  onCommitMessageChange: (message: string) => void
): void {
  const el = event.currentTarget
  const up = event.key === 'ArrowUp'
  if (
    (!up && event.key !== 'ArrowDown') ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.nativeEvent.isComposing ||
    el.selectionStart !== el.selectionEnd
  ) {
    return
  }
  const atEdge = up ? el.selectionStart === 0 : el.selectionEnd === el.value.length
  if (!atEdge && !event.altKey) {
    return
  }
  if (nav.key !== historyKey) {
    nav.key = historyKey
    nav.index = -1
  }
  if (nav.index === -1) {
    nav.entries = readCommitMessageHistory(historyKey)
    nav.draft = el.value
  }
  const nextIndex = up ? nav.index + 1 : nav.index - 1
  if (nextIndex < -1 || nextIndex >= nav.entries.length) {
    return
  }
  event.preventDefault()
  nav.index = nextIndex
  const value = nextIndex === -1 ? nav.draft : nav.entries[nextIndex]
  onCommitMessageChange(value)
  const caret = up ? 0 : value.length
  requestAnimationFrame(() => el.setSelectionRange(caret, caret))
}

export function CommitMessageComposer({
  commitMessage,
  disabled,
  onCommitMessageChange,
  describedBy,
  showGenerate,
  isGenerating,
  onCancelGenerate,
  isGenerateDisabled,
  onGenerate,
  generateTooltip,
  placeholder,
  historyKey
}: {
  commitMessage: string
  disabled: boolean
  onCommitMessageChange: (message: string) => void
  describedBy: string
  showGenerate: boolean
  isGenerating: boolean
  onCancelGenerate: () => void
  isGenerateDisabled: boolean
  onGenerate: () => void
  generateTooltip?: string
  placeholder?: string
  historyKey?: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const historyNav = useRef<HistoryNavigation>({ key: null, index: -1, draft: '', entries: [] })
  return (
    <div className="relative">
      {/* Sized by its laid-out text, soft wraps included, between one and ten lines. */}
      <textarea
        rows={1}
        value={commitMessage}
        disabled={disabled}
        onChange={(e) => {
          historyNav.current.index = -1
          onCommitMessageChange(e.target.value)
        }}
        onKeyDown={(event) => {
          if (historyKey) {
            navigateCommitHistory(event, historyKey, historyNav.current, onCommitMessageChange)
          }
        }}
        placeholder={
          placeholder ?? t('auto.components.right.sidebar.SourceControl.0d0a8359d3', 'Message')
        }
        aria-label={t('auto.components.right.sidebar.SourceControl.b94112eb9e', 'Commit message')}
        aria-describedby={describedBy || undefined}
        // Reserve Generate icon space and pin disabled borders so Chromium cannot wash out the field outline.
        className={`mt-0.5 max-h-[calc(10lh+0.75rem+2px)] min-h-[calc(1lh+0.75rem+2px)] w-full resize-none [field-sizing:content] appearance-none rounded-md border border-input bg-background shadow-xs px-2 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:border-input disabled:bg-background disabled:text-foreground disabled:shadow-xs dark:bg-input/30 dark:disabled:bg-input/30 ${
          showGenerate ? 'pr-8' : ''
        }`}
      />
      {showGenerate &&
        (isGenerating ? (
          // CSS hover/focus swaps the generation spinner for a cancel square without React state.
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onCancelGenerate()}
                aria-label={t(
                  'auto.components.right.sidebar.SourceControl.ddc1fbd690',
                  'Stop generating commit message'
                )}
                className="group absolute right-1.5 top-1.5 inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-destructive/40"
              >
                <RefreshCw className="size-3.5 animate-spin group-hover:hidden group-focus-visible:hidden" />
                <Square className="hidden size-3.5 fill-current group-hover:block group-focus-visible:block" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left" sideOffset={6}>
              {t(
                'auto.components.right.sidebar.SourceControl.37a81f29ad',
                'Generating commit message. Click to stop.'
              )}
            </TooltipContent>
          </Tooltip>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-disabled={isGenerateDisabled}
                onClick={(event) => {
                  if (isGenerateDisabled) {
                    event.preventDefault()
                    return
                  }
                  onGenerate()
                }}
                aria-label={t(
                  'auto.components.right.sidebar.SourceControl.461575b9bc',
                  'Generate commit message with AI'
                )}
                className={cn(
                  'absolute right-1.5 top-1.5 inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                  isGenerateDisabled &&
                    'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-muted-foreground'
                )}
              >
                <Sparkles className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="left" sideOffset={6}>
              {generateTooltip ??
                t('auto.components.right.sidebar.SourceControl.b16b8f0e4b', 'ai commit msg')}
            </TooltipContent>
          </Tooltip>
        ))}
    </div>
  )
}
