import { GitCommitHorizontal, Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

type TaskFolderCommitButtonProps = {
  tooltip: string
  disabled: boolean
  committing: boolean
  batch: boolean
  count: number
  onClick: () => void
}

export function TaskFolderCommitButton({
  tooltip,
  disabled,
  committing,
  batch,
  count,
  onClick
}: TaskFolderCommitButtonProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex min-w-0" tabIndex={disabled ? 0 : undefined}>
          <Button
            type="button"
            variant="composer-primary"
            size="xs-tight"
            className="min-w-0 w-full"
            aria-description={tooltip}
            disabled={disabled}
            onClick={onClick}
          >
            {committing ? (
              <Loader2 className="size-3 motion-safe:animate-spin" />
            ) : (
              <GitCommitHorizontal className="hidden size-3.5 @min-[280px]:block" />
            )}
            <span className="truncate">
              {batch
                ? t('sourceControl.multiRepo.batchCommit', 'Commit ({{count}})', { count })
                : t('sourceControl.multiRepo.commit', 'Commit')}
            </span>
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">{tooltip}</TooltipContent>
    </Tooltip>
  )
}
