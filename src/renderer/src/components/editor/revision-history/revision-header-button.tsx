import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { revisionHostName } from './revision-navigation-context'

// aria-disabled rather than disabled: the button stays focusable, so keyboard users reach the reason.
const BUTTON_CLASS =
  'p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground'

/** An editor title button; while `disabled`, `disabledReason` (when known) follows its label. */
export function RevisionHeaderButton({
  label,
  disabledReason,
  disabled,
  pressed,
  onClick,
  children
}: {
  label: string
  disabledReason?: string
  disabled?: boolean
  pressed?: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const off = disabled || disabledReason !== undefined
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={`${BUTTON_CLASS} ${pressed ? 'bg-accent text-foreground' : ''}`}
            onClick={off ? undefined : onClick}
            aria-disabled={off || undefined}
            aria-label={label}
            aria-description={off ? disabledReason : undefined}
            aria-pressed={pressed}
          >
            {children}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {disabledReason === undefined
            ? label
            : t('editor.gitBlame.hover.unavailableAction', '{{action}} ({{reason}})', {
                action: label,
                reason: disabledReason
              })}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** The hint naming the host to update for an action its Orca is too old for. */
export function useUpdateHostReason(git: RuntimeGitContext | null): (label: string) => string {
  const t = useTranslate()
  const host = useAppStore((s) => revisionHostName(s, git))
  return (label) =>
    t('sourceControl.views.updateHost', 'Update Orca on {{host}} to use {{view}}', {
      host,
      view: label
    })
}
