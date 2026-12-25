import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { listClaudeProfileHomesAsync } from '../../claude-accounts/profiles/claude-profile-homes'
import { isPlainObject } from '../../agent-hooks/installation/configuration/hooks-json-read'
import { getSharedManagedScriptPath } from '../../agent-hooks/installation/scripts/managed-hook-script-path'
import {
  createManagedCommandMatcher,
  hookDefinitionHasManagedCommand,
  removeManagedCommands,
  withPreviousManagedAsync
} from '../../agent-hooks/installation/commands/managed-hook-command-matching'
import type {
  HookCommandConfig,
  HookDefinition,
  HooksConfig
} from '../../agent-hooks/installation/configuration/hook-config-schema'
import {
  getConfigPath,
  getNativeStatusLineCommand,
  getStatusLineScriptBaseName,
  getStatusLineScriptFileName,
  getStatusLineSlotState,
  type ClaudeCompatibleHookSettings
} from './hook-settings'
import { withClaudeAsyncPermissionRequest } from './claude-async-permission-request'
import type { ClaudeHookServiceOptions } from './claude-hook-status'

export function configHasManagedHooks(config: HooksConfig, scriptFileName: string): boolean {
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  return Object.values(config.hooks ?? {}).some(
    (definitions) =>
      Array.isArray(definitions) &&
      definitions.some((definition) =>
        hookDefinitionHasManagedCommand(definition, isManagedCommand)
      )
  )
}

export function upgradeManagedHooksToNative(
  config: HooksConfig,
  nativeHookFor: (eventName: string, managedHooks: HookCommandConfig[]) => HookCommandConfig,
  isCurrentNative: (eventName: string, managedHooks: HookCommandConfig[]) => boolean,
  scriptFileName: string,
  posixCommands: boolean
): { config: HooksConfig; changed: boolean } {
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const nextHooks = { ...config.hooks }
  let changed = false
  for (const [eventName, definitions] of Object.entries(nextHooks)) {
    if (
      !Array.isArray(definitions) ||
      !definitions.some((definition) =>
        hookDefinitionHasManagedCommand(definition, isManagedCommand)
      )
    ) {
      continue
    }
    const managedDefinition = definitions.find((definition) =>
      hookDefinitionHasManagedCommand(definition, isManagedCommand)
    )
    const managedHooks = definitions.flatMap((definition) =>
      Array.isArray(definition.hooks)
        ? definition.hooks.filter((hook) =>
            hookDefinitionHasManagedCommand({ hooks: [hook] }, isManagedCommand)
          )
        : []
    )
    if (isCurrentNative(eventName, managedHooks)) {
      continue
    }
    const skeleton: Record<string, unknown> = managedDefinition ? { ...managedDefinition } : {}
    delete skeleton.hooks
    const hook = withClaudeAsyncPermissionRequest(
      eventName,
      withPreviousManagedAsync(
        nativeHookFor(eventName, managedHooks),
        definitions,
        isManagedCommand
      ),
      posixCommands
    )
    const cleaned = removeManagedCommands(definitions, isManagedCommand)
    nextHooks[eventName] = [
      ...cleaned,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: preserved definition fields plus hooks array.
      { ...skeleton, hooks: [hook] } as HookDefinition
    ]
    changed = true
  }
  return { config: changed ? { ...config, hooks: nextHooks } : config, changed }
}

export function upgradeManagedStatusLineToNative(
  config: HooksConfig,
  settings: ClaudeCompatibleHookSettings,
  nativeExePath: string
): { config: HooksConfig; changed: boolean } {
  const statusLineFileName = getStatusLineScriptFileName(settings)
  if (getStatusLineSlotState(config, statusLineFileName) !== 'managed') {
    return { config, changed: false }
  }
  const current = config.statusLine
  if (!isPlainObject(current)) {
    return { config, changed: false }
  }
  const command = getNativeStatusLineCommand(settings, nativeExePath)
  if (current.command === command) {
    return { config, changed: false }
  }
  return {
    config: { ...config, statusLine: { ...current, type: 'command', command } },
    changed: true
  }
}

export function getClaudeLegacyHookFilePaths(options: ClaudeHookServiceOptions): string[] {
  const base = options.settings.scriptBaseName
  const paths = [
    getSharedManagedScriptPath(`${base}.sh`),
    getSharedManagedScriptPath(`${base}.cmd`)
  ]
  if (options.agent === 'claude') {
    paths.push(getSharedManagedScriptPath('claude-hook-impl.cmd'))
  }
  return paths
}

export function getClaudeLegacyStatusLineFilePaths(options: ClaudeHookServiceOptions): string[] {
  const base = getStatusLineScriptBaseName(options.settings)
  return [getSharedManagedScriptPath(`${base}.sh`), getSharedManagedScriptPath(`${base}.cmd`)]
}

export async function listClaudeHookConfigPaths(
  options: ClaudeHookServiceOptions
): Promise<string[]> {
  const settings = options.settings
  if (options.agent !== 'claude') {
    return [getConfigPath(settings)]
  }
  const profiles = hasAppEnvironment()
    ? await listClaudeProfileHomesAsync(getAppEnvironment().getPath('userData'))
    : []
  return [
    ...new Set([getConfigPath(settings), ...profiles.map((dir) => getConfigPath(settings, dir))])
  ]
}
