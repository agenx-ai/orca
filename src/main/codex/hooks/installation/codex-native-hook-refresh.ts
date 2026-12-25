import type { AgentHookInstallStatus } from '../../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { errorStatus } from '../../../agent-hooks/installation/managed-agent-hook-status-report'
import { refreshManagedScriptIfPresent } from '../../../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { anyHookPathExists } from '../../../agent-hooks/installation/scripts/hook-path-presence'
import { writeManagedScript } from '../../../agent-hooks/installation/scripts/managed-hook-script-write'
import { readHooksJson } from '../../../agent-hooks/installation/configuration/hooks-json-read'
import {
  createManagedCommandMatcher,
  hookDefinitionHasManagedCommand
} from '../../../agent-hooks/installation/commands/managed-hook-command-matching'
import { getSharedManagedScriptPath } from '../../../agent-hooks/installation/scripts/managed-hook-script-path'
import {
  getOrcaManagedCodexHomePath,
  getSystemCodexHomePath
} from '../../configuration/homes/codex-home-paths'
import {
  CODEX_EVENT_LABEL,
  CODEX_EVENTS,
  computeOrcaCodexHookHashes,
  getConfigPath as getCodexHooksJsonPath,
  getManagedScriptPath
} from '../definitions/codex-hook-definition'
import { buildCodexHookCommandAsync } from '../definitions/codex-hook-command-form'
import {
  installCodexNativeHookExecutable,
  isCodexNativeHookCommand,
  publishCodexNativeHookExecutable
} from '../definitions/codex-hook-native-executable'
import {
  getManagedCodexHookHome,
  getRealHomeCodexHookHome
} from '../../trust/hooks/codex-hook-orca-approvals'
import { reconcileCodexHookEntriesInHome } from '../reconciliation/codex-real-home-hook-install'
import { getManagedScript } from '../definitions/codex-hook-script'

function codexHomeHasManagedHooks(home: string): boolean {
  const config = readHooksJson(getCodexHooksJsonPath(home))
  if (!config) {
    return false
  }
  const matcher = createManagedCommandMatcher('codex-hook.sh')
  return Object.values(config.hooks ?? {}).some(
    (definitions) =>
      Array.isArray(definitions) &&
      definitions.some((definition) => hookDefinitionHasManagedCommand(definition, matcher))
  )
}

function codexLegacyScriptPresent(): Promise<boolean> {
  return anyHookPathExists([
    getSharedManagedScriptPath('codex-hook.sh'),
    getSharedManagedScriptPath('codex-hook.cmd'),
    getManagedScriptPath()
  ])
}

function codexNativeHomes(): string[] {
  return [getSystemCodexHomePath(), getOrcaManagedCodexHomePath()]
}

function codexHomeManagedHookInfo(
  home: string,
  currentCommand: string
): {
  state: 'none' | 'native' | 'legacy'
  eventLabels: Set<string>
} {
  const config = readHooksJson(getCodexHooksJsonPath(home))
  const matcher = createManagedCommandMatcher('codex-hook.sh')
  const managedCommands: string[] = []
  const eventLabels = new Set<string>()
  for (const [eventName, definitions] of Object.entries(config?.hooks ?? {})) {
    if (!Array.isArray(definitions)) {
      continue
    }
    for (const definition of definitions) {
      if (!definition || typeof definition !== 'object' || !Array.isArray(definition.hooks)) {
        continue
      }
      for (const hook of definition.hooks) {
        if (hook && typeof hook.command === 'string' && matcher(hook.command)) {
          managedCommands.push(hook.command)
          const event = CODEX_EVENTS.find((name) => name === eventName)
          if (event) {
            eventLabels.add(CODEX_EVENT_LABEL[event])
          }
        }
      }
    }
  }
  if (managedCommands.length === 0) {
    return { state: 'none', eventLabels }
  }
  return {
    state: managedCommands.every((command) => command === currentCommand) ? 'native' : 'legacy',
    eventLabels
  }
}

export async function refreshCodexManagedScripts(): Promise<void> {
  const scriptPath = getManagedScriptPath()
  const command = await buildCodexHookCommandAsync(scriptPath)
  if (isCodexNativeHookCommand(command)) {
    const homes = codexNativeHomes()
    const hasState =
      (await codexLegacyScriptPresent()) || homes.some((home) => codexHomeHasManagedHooks(home))
    if (!(await publishCodexNativeHookExecutable(homes, { createMissing: hasState }))) {
      await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
      return
    }
    const infos = homes.map((home) => ({ home, info: codexHomeManagedHookInfo(home, command) }))
    const hasManagedConfig = infos.some(
      ({ info }) => info.state === 'legacy' || info.state === 'native'
    )
    if (!hasManagedConfig) {
      // No config points at Orca hooks: keep refreshing an existing legacy script.
      if (await codexLegacyScriptPresent()) {
        await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
      }
      return
    }
    const allHashes = computeOrcaCodexHookHashes(command)
    for (const { home, info } of infos) {
      if (info.state !== 'legacy') {
        continue
      }
      const hashes = Object.fromEntries(
        Object.entries(allHashes).filter(([label]) => info.eventLabels.has(label))
      )
      const hookHome =
        home === getSystemCodexHomePath()
          ? getRealHomeCodexHookHome()
          : getManagedCodexHookHome(home)
      await reconcileCodexHookEntriesInHome(
        hookHome,
        { hashes, isEnabled: () => true, convertOlderForms: true },
        { pristineBackup: false }
      )
    }
    return
  }
  await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
}

/** Resolves to the write failure when neither the binary nor the script entries fall back to is in place. */
export async function ensureCodexHookExecutableForReconcile(): Promise<
  AgentHookInstallStatus | undefined
> {
  const scriptPath = getManagedScriptPath()
  const command = await buildCodexHookCommandAsync(scriptPath)
  if (isCodexNativeHookCommand(command)) {
    const homes = codexNativeHomes()
    try {
      if (
        installCodexNativeHookExecutable(homes) ||
        (await publishCodexNativeHookExecutable(homes, { createMissing: true }))
      ) {
        return undefined
      }
    } catch (error) {
      console.warn(
        '[codex-hook-service] could not install the Codex native hook executable:',
        error
      )
    }
  }
  try {
    writeManagedScript(scriptPath, getManagedScript())
    return undefined
  } catch (error) {
    console.warn('[codex-hook-service] could not write the Codex hook script:', error)
    return errorStatus('codex', error)
  }
}
