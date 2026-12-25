import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { dedupeInFlightRun } from '../../../runtime/concurrency/in-flight-run-dedupe'
import { getOrcaManagedCodexHomePath } from '../../configuration/homes/codex-home-paths'
import {
  refreshCodexRuntimeUserHooksExclusively,
  removeCodexHooksExclusively,
  removeCodexAccountHooks
} from './codex-hook-local-maintenance'
import { installCodexHooksRemote } from './codex-hook-remote-install'
import { readCurrentCodexHookStatus } from '../reconciliation/codex-hook-status'
import { readEveryKnownCodexHookHashes } from '../../trust/hooks/codex-hook-hash-lookup'
import {
  reconcileCodexHooks,
  resolveCodexHookAccountHomes
} from '../reconciliation/codex-hook-reconcile'
import { cleanupLegacyManagedHookRepresentations } from '../reconciliation/codex-hook-legacy-cleanup'
import { runExclusivelyForRuntimeAndSystemTrustConfig } from '../../trust/hooks/codex-hook-trust-queue'
import { refreshWslRuntimeUserHooks, skippedWslHookInstallStatus } from './codex-hook-wsl-runtime'
import { normalizeCodexTrustProjectPath as getWslReconciliationKey } from '../../trust/identity/codex-trust-identity'
import {
  createCodexWslRuntimeHookInstallPlan,
  isCodexWslRuntimeHome,
  type CodexWslRuntimeHookTarget
} from './codex-wsl-hook-install-plan'
import {
  CodexHookLaunchPreparation,
  type CodexLaunchConfigPreparation
} from './codex-hook-launch-preparation'
import {
  ensureCodexHookExecutableForReconcile,
  refreshCodexManagedScripts
} from './codex-native-hook-refresh'
import { installCodexHooksForRuntimeHome } from './codex-wsl-runtime-hook-install'

export class CodexHookService {
  async refreshManagedScripts(): Promise<void> {
    this.localLaunchPreparation.clear()
    await refreshCodexManagedScripts()
  }

  private readonly wslReconciliationGeneration = new Map<string, number>()
  private readonly wslInstallsInFlight = new Map<string, Promise<AgentHookInstallStatus | null>>()
  private readonly localLaunchPreparation = new CodexHookLaunchPreparation()

  private supersedeWslReconciliation(runtimeHomePath: string | null | undefined): number {
    if (!runtimeHomePath) {
      return 0
    }
    const key = getWslReconciliationKey(runtimeHomePath)
    const generation = (this.wslReconciliationGeneration.get(key) ?? 0) + 1
    this.wslReconciliationGeneration.set(key, generation)
    return generation
  }

  async installForRuntimeHome(
    runtimeHomePath: string | null | undefined,
    target?: CodexWslRuntimeHookTarget
  ): Promise<AgentHookInstallStatus | null> {
    const generation = this.supersedeWslReconciliation(runtimeHomePath)
    return installCodexHooksForRuntimeHome(
      runtimeHomePath,
      target,
      (key) => this.wslReconciliationGeneration.get(key) === generation
    )
  }

  installForRuntimeHomeSerialized(
    runtimeHomePath: string | null | undefined,
    target?: CodexWslRuntimeHookTarget
  ): Promise<AgentHookInstallStatus | null> {
    if (!runtimeHomePath) {
      return Promise.resolve(null)
    }
    const targetKey = target?.runtime === 'wsl' ? target.wslDistro?.trim().toLowerCase() : ''
    return dedupeInFlightRun(
      this.wslInstallsInFlight,
      `${getWslReconciliationKey(runtimeHomePath)}\0${targetKey ?? ''}`,
      () => this.installForRuntimeHome(runtimeHomePath, target)
    )
  }

  async prepareRuntimeHomeForLaunch(
    runtimeHomePath: string | null | undefined,
    target: CodexWslRuntimeHookTarget | undefined,
    isHooksEnabled: () => boolean,
    launchesCodex: boolean,
    configPreparation?: CodexLaunchConfigPreparation,
    configOnly = false
  ): Promise<AgentHookInstallStatus> {
    if (configOnly) {
      return this.localLaunchPreparation.mirrorConfigForLaunchPrep(configPreparation)
    }
    if (isHooksEnabled()) {
      // Install hooks into the managed account's launch home, where its Codex reads trust.
      const wslStatus = await this.installForRuntimeHomeSerialized(runtimeHomePath, target)
      // A WSL home skipped for a stopped distro must not fall to the host writer, over UNC.
      if (!wslStatus && runtimeHomePath && isCodexWslRuntimeHome(runtimeHomePath, target)) {
        return skippedWslHookInstallStatus(runtimeHomePath)
      }
      return (
        wslStatus ??
        (await this.installForLaunchPrep(
          runtimeHomePath ?? undefined,
          launchesCodex,
          isHooksEnabled,
          configPreparation
        ))
      )
    }
    return (
      this.refreshRuntimeUserHooksForRuntimeHome(runtimeHomePath, target) ??
      (await this.refreshRuntimeUserHooksForLaunchPrep(
        runtimeHomePath ?? undefined,
        configPreparation
      ))
    )
  }

  refreshRuntimeUserHooksForRuntimeHome(
    runtimeHomePath: string | null | undefined,
    target?: CodexWslRuntimeHookTarget
  ): AgentHookInstallStatus | null {
    this.supersedeWslReconciliation(runtimeHomePath)
    const wslPlan = createCodexWslRuntimeHookInstallPlan(runtimeHomePath, target)
    return wslPlan ? refreshWslRuntimeUserHooks(wslPlan) : null
  }

  getStatus(...args: Parameters<typeof readCurrentCodexHookStatus>): AgentHookInstallStatus {
    return readCurrentCodexHookStatus(...args)
  }

  /** App start and explicit enablement may convert older builds' real-home entries. */
  async reconcileHooks(): Promise<AgentHookInstallStatus> {
    this.localLaunchPreparation.clear()
    const firstFailure = await ensureCodexHookExecutableForReconcile()
    const failed = await reconcileCodexHooks({ convertOlderForms: true })
    const scriptFailure = firstFailure && (await ensureCodexHookExecutableForReconcile())
    await cleanupLegacyManagedHookRepresentations()
    const status = this.getStatus(undefined, failed?.home)
    // Without entries nothing runs the script, so the ordinary status says it all.
    const failure = failed?.status ?? (status.managedHooksPresent ? scriptFailure : undefined)
    return failure ? { ...failure, managedHooksPresent: status.managedHooksPresent } : status
  }

  // Managed accounts pass their own CODEX_HOME; plain terminal launches skip waiting for Codex's answer.
  async install(
    runtimeHomePath: string = getOrcaManagedCodexHomePath(),
    launchesCodex = true,
    isHooksEnabled: () => boolean = () => true
  ): Promise<AgentHookInstallStatus> {
    this.localLaunchPreparation.clear()
    return this.localLaunchPreparation.install(runtimeHomePath, launchesCodex, isHooksEnabled)
  }

  // Reuse only a complete pass whose actual observations and fresh inputs still agree.
  installForLaunchPrep(
    runtimeHomePath: string | undefined,
    launchesCodex: boolean,
    isHooksEnabled: () => boolean,
    configPreparation?: CodexLaunchConfigPreparation
  ): Promise<AgentHookInstallStatus> {
    return this.localLaunchPreparation.installForLaunchPrep(
      runtimeHomePath ?? getOrcaManagedCodexHomePath(),
      launchesCodex,
      isHooksEnabled,
      configPreparation
    )
  }
  isConfigPreparationCurrent(runtimeHomePath: string): Promise<boolean> {
    return this.localLaunchPreparation.isConfigPreparationCurrent(runtimeHomePath)
  }
  refreshRuntimeUserHooksForLaunchPrep(
    runtimeHomePath?: string,
    configPreparation?: CodexLaunchConfigPreparation
  ): Promise<AgentHookInstallStatus> {
    return this.localLaunchPreparation.refreshRuntimeUserHooksForLaunchPrep(
      runtimeHomePath ?? getOrcaManagedCodexHomePath(),
      (home) => this.getStatus(home),
      configPreparation
    )
  }

  installRemote(
    sftp: SFTPWrapper,
    remoteHome: string,
    options?: { codexHomeDir?: string; deferTrustUntilConfigToml?: boolean }
  ): Promise<AgentHookInstallStatus> {
    return installCodexHooksRemote(sftp, remoteHome, options)
  }

  refreshRuntimeUserHooks(
    runtimeHomePath: string = getOrcaManagedCodexHomePath()
  ): Promise<AgentHookInstallStatus> {
    this.localLaunchPreparation.clear()
    return runExclusivelyForRuntimeAndSystemTrustConfig(runtimeHomePath, () =>
      this.refreshRuntimeUserHooksExclusively(runtimeHomePath)
    )
  }

  private refreshRuntimeUserHooksExclusively(
    runtimeHomePath: string
  ): Promise<AgentHookInstallStatus> {
    return refreshCodexRuntimeUserHooksExclusively(runtimeHomePath, (homePath) =>
      this.getStatus(homePath)
    )
  }

  remove(): Promise<AgentHookInstallStatus> {
    this.localLaunchPreparation.clear()
    const accounts = resolveCodexHookAccountHomes()
    if (accounts.length) {
      return removeCodexAccountHooks(accounts, () => this.removeSharedHooks())
    }
    return this.removeSharedHooks()
  }

  private removeSharedHooks(): Promise<AgentHookInstallStatus> {
    return runExclusivelyForRuntimeAndSystemTrustConfig(getOrcaManagedCodexHomePath(), () =>
      this.removeExclusively()
    )
  }

  private removeExclusively(): Promise<AgentHookInstallStatus> {
    // Include older Codex versions' hashes still held by the mirror.
    return removeCodexHooksExclusively(readEveryKnownCodexHookHashes(), () => this.getStatus())
  }
}
