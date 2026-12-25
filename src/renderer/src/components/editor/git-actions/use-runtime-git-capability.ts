import { useEffect, useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { runtimeGitTargetSupports } from '@/runtime/source-control/git/runtime-git-commit-actions-client'
import { useRuntimeTargetCapability } from '@/components/right-sidebar/source-control/folder/use-runtime-target-capability'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'

/**
 * A Git capability as the send's own check proves it: true, false, or null while unknown. A web
 * client's local runtime is its server, which updates separately from this bundle.
 */
export function useRuntimeGitCapability(
  target: RuntimeClientTarget | null,
  capability: RuntimeCapability
): boolean | null {
  const hostSupported = useRuntimeTargetCapability(target, capability)
  const probesWebServer = target?.kind === 'local' && isWebClientLocation()
  const [webProof, setWebProof] = useState<{
    capability: RuntimeCapability
    supported: boolean | null
  } | null>(null)
  useEffect(() => {
    if (!probesWebServer) {
      return
    }
    let stale = false
    void runtimeGitTargetSupports({ kind: 'local' }, capability).then((supported) => {
      if (!stale) {
        setWebProof({ capability, supported })
      }
    })
    return () => {
      stale = true
    }
  }, [probesWebServer, capability])
  if (!probesWebServer) {
    return hostSupported
  }
  return webProof?.capability === capability ? webProof.supported : null
}
