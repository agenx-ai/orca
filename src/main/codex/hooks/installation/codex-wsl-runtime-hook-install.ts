import { win32 as pathWin32 } from 'node:path'
import type { AgentHookInstallStatus } from '../../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { removeStaleWslRuntimeManagedHookTrustEntries } from '../../trust/hooks/codex-hook-trust-cleanup'
import { normalizeCodexTrustProjectPath as getWslReconciliationKey } from '../../trust/identity/codex-trust-identity'
import {
  getWslHookReconciliationAction,
  installManagedHooksIntoWslRuntime,
  isWslHookDistroBlocked
} from './codex-hook-wsl-runtime'
import {
  createCodexWslRuntimeHookInstallPlan,
  type CodexWslRuntimeHookTarget,
  type WslCanonicalPathSettlement
} from './codex-wsl-hook-install-plan'

export async function installCodexHooksForRuntimeHome(
  runtimeHomePath: string | null | undefined,
  target: CodexWslRuntimeHookTarget | undefined,
  isCurrentGeneration: (key: string) => boolean
): Promise<AgentHookInstallStatus | null> {
  let installedTrustConfigPath: string | null = null
  let installSucceeded = false
  // Canonical-path callbacks must wait for the async install to finish updating its flags.
  let markPrimaryInstallSettled!: () => void
  let reconciliationChain = new Promise<void>((resolve) => {
    markPrimaryInstallSettled = resolve
  })
  const reconcileSettledWslCanonicalPath = async (
    settlement: WslCanonicalPathSettlement
  ): Promise<void> => {
    if (!runtimeHomePath) {
      return
    }
    const key = getWslReconciliationKey(runtimeHomePath)
    const resolvedPlan =
      settlement.status === 'resolved'
        ? createCodexWslRuntimeHookInstallPlan(
            runtimeHomePath,
            target,
            () => settlement.canonicalPath
          )
        : null
    const action = getWslHookReconciliationAction({
      settlement,
      isCurrentGeneration: isCurrentGeneration(key),
      installedTrustConfigPath,
      resolvedTrustConfigPath: resolvedPlan?.trustConfigPath ?? null,
      installSucceeded
    })
    if (action === 'none') {
      return
    }
    // The probe settled after the install; the distro may have stopped since (E9).
    const distro = resolvedPlan?.wslDistro ?? wslPlan?.wslDistro
    if (!distro || (await isWslHookDistroBlocked(distro))) {
      return
    }
    if (action === 'remove') {
      try {
        removeStaleWslRuntimeManagedHookTrustEntries(
          pathWin32.join(runtimeHomePath, 'config.toml'),
          []
        )
      } catch (error) {
        console.warn('[codex-hook-service] failed to revoke stale WSL hook trust', error)
      }
      return
    }
    if (!resolvedPlan) {
      return
    }
    const status = await installManagedHooksIntoWslRuntime(resolvedPlan)
    if (!status) {
      return
    }
    if (status.state === 'error') {
      console.warn('[codex-hook-service] failed to reconcile WSL hook path', status.detail)
      return
    }
    installedTrustConfigPath = resolvedPlan.trustConfigPath
    installSucceeded = status.state === 'installed'
  }
  const onCanonicalPathSettled = (settlement: WslCanonicalPathSettlement): void => {
    const run = (): Promise<void> => reconcileSettledWslCanonicalPath(settlement)
    reconciliationChain = reconciliationChain.then(run, run)
    void reconciliationChain.catch((error: unknown) => {
      console.warn('[codex-hook-service] failed to reconcile WSL hook path', error)
    })
  }
  const wslPlan = createCodexWslRuntimeHookInstallPlan(
    runtimeHomePath,
    target,
    undefined,
    onCanonicalPathSettled
  )
  installedTrustConfigPath = wslPlan?.trustConfigPath ?? null
  try {
    const status = wslPlan ? await installManagedHooksIntoWslRuntime(wslPlan) : null
    installSucceeded = status?.state === 'installed'
    return status
  } finally {
    markPrimaryInstallSettled()
  }
}
