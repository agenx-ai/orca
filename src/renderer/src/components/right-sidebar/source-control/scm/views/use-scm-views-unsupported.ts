import { useEffect, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Translate } from '@/i18n/use-translate'
import { readCachedRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { runtimeEnvironmentSupportsCapabilities } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { subscribeRuntimeHostContactRegained } from '@/runtime/hosts/connections/runtime-host-contact-regained'
import type { RuntimeCapability } from '../../../../../../../shared/remote-runtime/protocol/protocol-version'
import type { ScmRepo } from '../repos/scm-repo-types'
import { SCM_VIEWS, type ScmViewId } from './scm-view-registry'

const VIEW_CAPABILITIES: readonly RuntimeCapability[] = [
  ...new Set(SCM_VIEWS.flatMap((view) => (view.capability ? [view.capability] : [])))
]

type Probe = { environmentId: string; supported: ReadonlySet<RuntimeCapability> }

const PROBE_RETRY_MS = 3000

/**
 * Views whose capability the active repository's host lacks, with the tooltip asking to update
 * it. Unknown support (not probed yet) counts as supported.
 */
export function useScmViewsUnsupported(
  repo: ScmRepo | null,
  t: Translate
): ReadonlyMap<ScmViewId, string> {
  const environmentId = repo?.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ?? null)
      : null
  )
  const [probe, setProbe] = useState<Probe | null>(null)
  const [contactGeneration, setContactGeneration] = useState(0)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!environmentId) {
      return
    }
    // A reconnect may reach an upgraded or rolled-back runtime.
    return subscribeRuntimeHostContactRegained(environmentId, () =>
      setContactGeneration((generation) => generation + 1)
    )
  }, [environmentId])
  useEffect(() => {
    if (!environmentId || VIEW_CAPABILITIES.length === 0) {
      return
    }
    let current = true
    let retry: ReturnType<typeof setTimeout> | undefined
    void runtimeEnvironmentSupportsCapabilities(environmentId, VIEW_CAPABILITIES)
      .then((results) => {
        if (current) {
          setProbe({
            environmentId,
            supported: new Set(VIEW_CAPABILITIES.filter((_, index) => results[index]))
          })
        }
      })
      // A failed probe proves nothing; retry so a re-probe after reconnect still lands.
      .catch(() => {
        if (current) {
          retry = setTimeout(() => setAttempt((value) => value + 1), PROBE_RETRY_MS)
        }
      })
    return () => {
      current = false
      if (retry !== undefined) {
        clearTimeout(retry)
      }
    }
  }, [attempt, environmentId, contactGeneration])

  const unsupported = new Map<ScmViewId, string>()
  if (!environmentId) {
    return unsupported
  }
  const probed = probe?.environmentId === environmentId ? probe.supported : null
  for (const view of SCM_VIEWS) {
    if (!view.capability) {
      continue
    }
    const supported = probed
      ? probed.has(view.capability)
      : readCachedRuntimeEnvironmentCapability(environmentId, view.capability)
    if (supported === false) {
      unsupported.set(
        view.id,
        t('sourceControl.views.updateHost', 'Update Orca on {{host}} to use {{view}}', {
          host: hostName ?? environmentId,
          view: view.title(t)
        })
      )
    }
  }
  return unsupported
}
