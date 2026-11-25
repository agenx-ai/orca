import React, { useMemo } from 'react'
import { Pin, PinOff, Route } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ScmViewTitleActionsProps } from '../scm-view-registry'
import { useFileHistoryOptions } from './file-history-options'
import { findFileHistoryRepo, pinnedFileHistoryFile } from './file-history-repo'
import { useFileHistoryEditorFile } from './use-file-history-editor-file'

function HeaderToggle({
  label,
  testId,
  pressed,
  disabled,
  onClick,
  children
}: {
  label: string
  testId: string
  pressed: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button fires no pointer events, so the wrapper shows its tooltip. */}
        <span className="inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={cn('size-5', pressed && 'bg-accent text-foreground')}
            data-testid={testId}
            aria-label={label}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={onClick}
          >
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * File History header: Pin (stop following the editor, keeping the repository and host the file
 * resolved to) and Follow Renames.
 */
export function FileHistoryTitleActions({ repos }: ScmViewTitleActionsProps): React.JSX.Element {
  const t = useTranslate()
  const options = useFileHistoryOptions()
  const editorFile = useFileHistoryEditorFile()
  const match = useMemo(
    () => (editorFile ? findFileHistoryRepo(repos, editorFile) : null),
    [repos, editorFile]
  )
  const pinnable =
    editorFile && match && match !== 'ambiguous' ? pinnedFileHistoryFile(editorFile, match) : null
  const pinned = options.pinned !== null
  return (
    <>
      <HeaderToggle
        label={
          pinned
            ? t('sourceControl.views.fileHistory.unpin', 'Unpin')
            : t('sourceControl.views.fileHistory.pin', 'Pin to This File')
        }
        testId="scm-file-history-pin"
        pressed={pinned}
        disabled={!pinned && !pinnable}
        onClick={() => options.setPinned(pinned ? null : pinnable)}
      >
        {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </HeaderToggle>
      <HeaderToggle
        label={t('sourceControl.views.fileHistory.followRenames', 'Follow Renames')}
        testId="scm-file-history-follow"
        pressed={options.follow}
        onClick={() => options.setFollow(!options.follow)}
      >
        <Route className="size-3.5" />
      </HeaderToggle>
    </>
  )
}
