import { isWorkBlockedOrcadUpdate } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { managedServerOutcomeLabel } from './managed-server-copy'

export function outcomeMessage(
  result: Parameters<typeof managedServerOutcomeLabel>[0]
): string | null {
  return result.outcome === 'deferred' ||
    result.outcome === 'refused' ||
    result.outcome === 'failed'
    ? managedServerOutcomeLabel(result)
    : null
}

/** The build a deferral says the host ran; undefined when it names none. */
export function deferredIncumbent(result: {
  outcome: string
  incumbentVersion?: string | null
}): string | null | undefined {
  return result.outcome === 'deferred' ? result.incumbentVersion : undefined
}

export function blockedUpdateCode(result: { outcome: string; code?: string }): string | null {
  return result.outcome === 'deferred' && isWorkBlockedOrcadUpdate(result.code)
    ? (result.code ?? null)
    : null
}
