import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

/** Copy for Update anyway; it states only what the forced update was verified to keep. */
export function forceUpdateMessage(
  t: Translate = translate,
  held: { uncounted?: true; liveTerminals?: number } = {}
): string {
  if (held.uncounted) {
    return uncountedForceUpdateMessage(t)
  }
  if (held.liveTerminals !== undefined) {
    return t('localBuild.liveTerminals', '{{count}} live terminals will reconnect after restart.', {
      count: held.liveTerminals,
      defaultValue_one: '{{count}} live terminal will reconnect after restart.'
    })
  }
  return t(
    'auto.components.settings.managedServers.row.forceUpdate',
    'Terminals keep running and reconnect after the server restarts.'
  )
}

/** Copy for forcing past a terminal count nobody answered, in the planner's two admissions. */
export function uncountedForceUpdateMessage(t: Translate = translate): string {
  return t(
    'auto.components.settings.managedServers.row.forceUpdateUncounted',
    'Orca couldn’t count the terminals on this host. A forced update goes ahead only in two cases: no terminal daemon is running there, and any terminals Orca’s server runs itself end; or the new server can reach every running terminal daemon, and Orca’s server reports that it runs no terminals itself.'
  )
}

/** After an end-and-update, the confirmed terminals left unclosed, still running, or not confirmed ended. */
export function endTerminalsOutcomeMessages(
  result: { stillRunning: number; unconfirmed: number; notClosed: number },
  t: Translate = translate
): string[] {
  return [
    ...(result.notClosed > 0
      ? [
          t(
            'auto.components.settings.managedServers.blockedUpdate.notClosed',
            'Orca left {{count}} of the terminals running: the server could have started admitting new terminals again before Orca reached them.',
            { count: result.notClosed }
          )
        ]
      : []),
    ...(result.stillRunning > 0
      ? [
          t(
            'auto.components.settings.managedServers.blockedUpdate.stillRunning',
            '{{count}} of the terminals kept running after Orca closed them, so the update may still be waiting for them.',
            { count: result.stillRunning }
          )
        ]
      : []),
    ...(result.unconfirmed > 0
      ? [
          t(
            'auto.components.settings.managedServers.blockedUpdate.unconfirmed',
            'Orca closed {{count}} of the terminals but couldn’t confirm they ended.',
            { count: result.unconfirmed }
          )
        ]
      : [])
  ]
}

/** The server changed between the confirmation and the click, so nothing was ended. */
export function staleBlockedUpdateMessage(t: Translate = translate): string {
  return t(
    'auto.components.settings.managedServers.blockedUpdate.stale',
    'Nothing was ended: this server changed since the terminals were listed. Check it and try again.'
  )
}
