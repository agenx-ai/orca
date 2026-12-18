import {
  ArrowUpCircle,
  CircleSlash,
  RefreshCw,
  RotateCcw,
  ServerOff,
  Trash2,
  Wrench
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../../ui/dropdown-menu'
import type { ManagedServerLifecycle } from './use-managed-server-lifecycle'

export function ManagedServerMenuItems({
  lifecycle,
  forgettable
}: {
  lifecycle: ManagedServerLifecycle
  forgettable: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { status, recovery, busy, run } = lifecycle
  const disabled = busy !== null
  return (
    <>
      <DropdownMenuItem disabled={disabled} onSelect={() => void lifecycle.loadStatus()}>
        <RefreshCw />
        {t('auto.components.settings.managedServers.row.refresh', 'Refresh status')}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={disabled} onSelect={() => void run('update')}>
        <ArrowUpCircle />
        {t(
          'auto.components.settings.managedServers.row.updateOrcaOnHost',
          'Update Orca on this host'
        )}
      </DropdownMenuItem>
      {status?.updateWhenIdle ? (
        <DropdownMenuItem disabled={disabled} onSelect={() => void run('cancelUpdateWhenIdle')}>
          <CircleSlash />
          {t(
            'auto.components.settings.managedServers.blockedUpdate.cancelWaiting',
            'Cancel automatic update'
          )}
        </DropdownMenuItem>
      ) : null}
      {status?.rollbackAvailable ? (
        <DropdownMenuItem disabled={disabled} onSelect={() => void run('rollback')}>
          <RotateCcw />
          {t('auto.components.settings.managedServers.row.rollback', 'Roll back')}
        </DropdownMenuItem>
      ) : null}
      {/* Cancel stop owns the primary slot during decommission; keep Recover in the menu. */}
      {recovery?.operation === 'decommission' ? (
        <DropdownMenuItem disabled={disabled} onSelect={() => void run('recover')}>
          <Wrench />
          {t('auto.components.settings.managedServers.row.recover', 'Recover')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        disabled={disabled}
        onSelect={() => {
          lifecycle.setConfirmingForget(false)
          lifecycle.setConfirmingStop(true)
        }}
      >
        <ServerOff />
        {t('auto.components.settings.managedServers.row.stop', 'Stop…')}
      </DropdownMenuItem>
      {forgettable ? (
        <DropdownMenuItem
          variant="destructive"
          disabled={disabled}
          onSelect={() => {
            lifecycle.setConfirmingStop(false)
            lifecycle.setConfirmingForget(true)
          }}
        >
          <Trash2 />
          {t('auto.components.settings.managedServers.row.forget', 'Forget…')}
        </DropdownMenuItem>
      ) : null}
    </>
  )
}
