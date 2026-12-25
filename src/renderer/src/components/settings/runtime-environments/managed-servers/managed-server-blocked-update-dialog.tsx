import type { OrcadUpdateTerminalFate } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '../../../ui/LoadingSpinner'
import { Button } from '../../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { forceUpdateMessage } from './managed-server-copy'
import { blockedUpdateChatSessions } from './use-managed-server-blocked-update'
import {
  blockedUpdateEndHandles,
  blockedUpdateUpdatesWithoutList,
  type ManagedServerBlockedUpdate,
  type ManagedServerLifecycle
} from './use-managed-server-lifecycle'

function fateLabel(fate: OrcadUpdateTerminalFate, t: Translate): string {
  switch (fate) {
    case 'kept':
      return t(
        'auto.components.settings.managedServers.blockedUpdate.kept',
        'Kept through the update'
      )
    case 'ends':
      return t('auto.components.settings.managedServers.blockedUpdate.ends', 'Ends')
    case 'unknown':
      return t('auto.components.settings.managedServers.blockedUpdate.mayEnd', 'May end')
  }
}

function endRefusalLabel(
  refusal: NonNullable<ManagedServerBlockedUpdate['endRefusal']>,
  t: Translate
): string {
  switch (refusal.ended) {
    case 'all':
      return t(
        'auto.components.settings.managedServers.blockedUpdate.stillDeferred',
        'Orca ended the confirmed terminals, but the update still can’t go ahead. {{reason}}',
        { reason: refusal.reason }
      )
    case 'partial':
      return t(
        'auto.components.settings.managedServers.blockedUpdate.partlyEnded',
        'Orca closed confirmed terminals, but not every one is confirmed ended, and the update can’t go ahead yet. {{reason}}',
        { reason: refusal.reason }
      )
    case 'none':
      return t(
        'auto.components.settings.managedServers.blockedUpdate.refused',
        'Nothing was ended: the update can’t go ahead yet. {{reason}}',
        { reason: refusal.reason }
      )
  }
}

/** Review what the restart interrupts before confirming a blocked update. */
export function ManagedServerBlockedUpdateDialog({
  lifecycle
}: {
  lifecycle: ManagedServerLifecycle
}): React.JSX.Element {
  const t = useTranslate()
  const { blockedUpdate: blocked, busy, run } = lifecycle
  const working = busy === 'endTerminalsAndUpdate' || busy === 'updateWhenIdle'
  const listing = blocked !== null && blocked.terminals === null && blocked.listError === null
  // Nothing is offered for ending, nor forced past, until the host listed what would end.
  const listed = Boolean(blocked?.terminals) && !blocked?.listError
  const terminals = blocked?.terminals?.terminals ?? []
  const endCount = blocked ? blockedUpdateEndHandles(blocked).length : 0
  const keeps = terminals.some((terminal) => terminal.fate === 'kept')
  const mayEnd = terminals.some((terminal) => terminal.fate === 'unknown')
  const unlisted = blocked?.terminals?.unlisted ?? 0
  const uncounted = blocked?.terminals?.uncounted ?? blocked?.uncounted ?? false
  const chats = blocked ? blockedUpdateChatSessions(blocked) : undefined
  const chatWarning =
    chats === 'running'
      ? t(
          'auto.components.settings.managedServers.blockedUpdate.chatsRunning',
          'Chats are running on this host. Updating now will interrupt any turns in progress.'
        )
      : chats === null
        ? t(
            'auto.components.settings.managedServers.blockedUpdate.chatsUncounted',
            'Orca can’t tell whether chats are running. Updating now may interrupt them.'
          )
        : typeof chats === 'number' && chats > 0
          ? t(
              'auto.components.settings.managedServers.blockedUpdate.chatsCounted',
              'Chats running: {{total}}. Updating now will interrupt any turns in progress.',
              { total: chats }
            )
          : null
  // Only a host that can show it runs nothing can be waited on; an uncounted one must first list and prove it.
  const waitable = blocked?.terminals?.idleProvable === true || !uncounted
  // A failed list can still allow an update that closes no terminals.
  const updatesWithoutList = blocked ? blockedUpdateUpdatesWithoutList(blocked) : false
  // Closing never cancels a running action; its result still arrives as a toast.
  return (
    <Dialog
      open={blocked !== null}
      onOpenChange={(open) => !open && lifecycle.closeBlockedUpdate()}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t(
              'auto.components.settings.managedServers.blockedUpdate.title',
              'Review update impact'
            )}
          </DialogTitle>
          <DialogDescription>
            {uncounted
              ? t(
                  'auto.components.settings.managedServers.blockedUpdate.uncounted',
                  'Orca couldn’t count the terminals in this host’s terminal daemon, so it can’t promise any of them survives the restart.'
                )
              : (chatWarning ??
                t(
                  'auto.components.settings.managedServers.blockedUpdate.description',
                  'Orca’s server on this host will restart to install the update.'
                ))}
            {uncounted && chatWarning ? ` ${chatWarning}` : null}
          </DialogDescription>
        </DialogHeader>
        {listing ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoadingSpinner className="size-3" />
            {t(
              'auto.components.settings.managedServers.blockedUpdate.listing',
              'Listing terminals…'
            )}
          </p>
        ) : null}
        {blocked?.listError ? (
          <p className="text-sm text-destructive">
            {t(
              'auto.components.settings.managedServers.blockedUpdate.listFailed',
              'Orca couldn’t list this host’s terminals: {{error}}',
              { error: blocked.listError }
            )}
          </p>
        ) : null}
        {blocked?.terminals && terminals.length === 0 && blocked.terminals.unlisted !== 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              'auto.components.settings.managedServers.blockedUpdate.noneListed',
              'No terminal here names itself. They may run in another Orca or in the background.'
            )}
          </p>
        ) : null}
        {terminals.length > 0 ? (
          <ul className="scrollbar-sleek max-h-64 divide-y divide-border overflow-auto rounded-md border border-border">
            {terminals.map((terminal) => (
              <li key={terminal.handle} className="flex items-center gap-3 px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {terminal.foregroundProcess ??
                      t(
                        'auto.components.settings.managedServers.blockedUpdate.unknownProgram',
                        'Unknown program'
                      )}
                  </p>
                  <p className="truncate font-mono text-muted-foreground">{terminal.cwd ?? '—'}</p>
                </div>
                <span
                  className={cn(
                    'shrink-0',
                    terminal.fate === 'ends' ? 'text-status-warning' : 'text-muted-foreground'
                  )}
                >
                  {fateLabel(terminal.fate, t)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {unlisted > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.managedServers.blockedUpdate.unlisted',
              'Orca can’t list {{count}} more running terminals here, such as ones from another desktop or in the background. They can keep the update waiting.',
              { count: unlisted }
            )}
          </p>
        ) : null}
        {keeps ? <p className="text-xs text-muted-foreground">{forceUpdateMessage(t)}</p> : null}
        {mayEnd ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.managedServers.blockedUpdate.mayEndNote',
              'Orca can’t tell whether the update keeps the terminals marked “May end”, so it leaves them running. Updating may still end them.'
            )}
          </p>
        ) : null}
        {blocked?.endRefusal ? (
          <p className="text-xs text-destructive">{endRefusalLabel(blocked.endRefusal, t)}</p>
        ) : null}
        {waitable || listing ? null : (
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.managedServers.blockedUpdate.whenIdleUnavailable',
              'Orca’s server on this host can’t report when its terminals end, so Orca can’t update it automatically. Close the terminals, then update.'
            )}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => lifecycle.closeBlockedUpdate()}>
            {t('auto.components.settings.managedServers.row.notNow', 'Not now')}
          </Button>
          <Button
            variant="outline"
            disabled={working || !waitable}
            onClick={() => void run('updateWhenIdle')}
          >
            {busy === 'updateWhenIdle' ? <LoadingSpinner className="size-3" /> : null}
            {t(
              'auto.components.settings.managedServers.blockedUpdate.whenIdle',
              'Update when idle'
            )}
          </Button>
          {blocked?.listError && !updatesWithoutList ? null : (
            <Button
              variant={endCount > 0 || chatWarning ? 'destructive' : 'default'}
              disabled={working || !(listed || updatesWithoutList)}
              onClick={() => void run('endTerminalsAndUpdate')}
            >
              {busy === 'endTerminalsAndUpdate' ? <LoadingSpinner className="size-3" /> : null}
              {endCount > 0
                ? t(
                    'auto.components.settings.managedServers.blockedUpdate.endAndUpdate',
                    'End these terminals and update now'
                  )
                : t(
                    'auto.components.settings.managedServers.blockedUpdate.updateNow',
                    'Update now'
                  )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
