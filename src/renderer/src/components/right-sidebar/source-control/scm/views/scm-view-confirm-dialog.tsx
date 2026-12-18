import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'

export type ScmViewConfirmOptions = {
  title: string
  description: string
  /** The branch, tag or commit acted on, shown under the description. */
  subject?: string
  confirmLabel: string
  destructive?: boolean
  /** Asks to pick one value (e.g. a remote); the first is preselected. */
  choice?: { label: string; options: readonly string[] }
}

type Request = ScmViewConfirmOptions & { id: number; resolve: (value: string | null) => void }

/**
 * A confirmation in the views pane's dialog style. `confirm` resolves whether the user confirmed,
 * `choose` the picked value or null; render `dialog` with the write's busy state, so the confirm
 * button is off while a write runs or the host takes no writes.
 */
export function useScmViewConfirm() {
  const [request, setRequest] = useState<Request | null>(null)
  const [nextId, setNextId] = useState(0)
  const ask = (options: ScmViewConfirmOptions): Promise<string | null> =>
    new Promise((resolve) => {
      setNextId(nextId + 1)
      setRequest({ ...options, id: nextId, resolve })
    })
  const settle = (value: string | null): void => {
    request?.resolve(value)
    setRequest(null)
  }
  return {
    confirm: (options: Omit<ScmViewConfirmOptions, 'choice'>): Promise<boolean> =>
      ask(options).then((value) => value !== null),
    choose: (
      options: ScmViewConfirmOptions & { choice: NonNullable<ScmViewConfirmOptions['choice']> }
    ) => ask(options),
    dialog: (busy: boolean): React.JSX.Element | null =>
      request ? (
        <ScmViewConfirmDialog
          key={request.id}
          options={request}
          busy={busy}
          onCancel={() => settle(null)}
          onConfirm={settle}
        />
      ) : null
  }
}

function ScmViewConfirmDialog({
  options,
  busy,
  onCancel,
  onConfirm
}: {
  options: ScmViewConfirmOptions
  busy: boolean
  onCancel: () => void
  /** The picked value, or '' without a choice. */
  onConfirm: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const choice = options.choice
  const [value, setValue] = useState(choice?.options[0] ?? '')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel()
        }
      }}
    >
      <DialogContent className="max-w-md" data-testid="scm-view-confirm">
        <DialogHeader>
          <DialogTitle size="compact">{options.title}</DialogTitle>
          <DialogDescription size="compact">{options.description}</DialogDescription>
        </DialogHeader>
        {options.subject ? (
          <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-xs">
            <div className="break-all font-medium text-foreground">{options.subject}</div>
          </div>
        ) : null}
        {choice ? (
          <div className="space-y-1.5">
            <Label variant="dialog-field">{choice.label}</Label>
            <Select value={value} onValueChange={setValue}>
              <SelectTrigger
                size="sm"
                density="compact"
                className="w-full"
                aria-label={choice.label}
              >
                <SelectValue placeholder={choice.label} />
              </SelectTrigger>
              <SelectContent>
                {choice.options.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('auto.components.right.sidebar.FolderRepoScm.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant={options.destructive ? 'destructive' : 'default'}
            autoFocus
            disabled={busy || (choice !== undefined && !value)}
            onClick={() => onConfirm(value)}
          >
            {options.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
