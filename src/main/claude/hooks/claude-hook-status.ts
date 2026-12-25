import { existsSync } from 'node:fs'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus,
  AgentHookTarget
} from '../../../shared/agent-hook-listener/configuration/agent-hook-types'
import {
  hooksJsonErrorStatus,
  isPlainObject,
  readHooksJsonWithRaw
} from '../../agent-hooks/installation/configuration/hooks-json-read'
import { getInstalledNativeHookExecutablePath } from '../../agent-hooks/installation/commands/native-hook-executable'
import { isNativeHookCommand } from '../../agent-hooks/installation/commands/native-hook-command'
import {
  getWindowsClaudeHookFileStatus,
  getWindowsClaudeHookPayloadPath
} from './windows-hook-files'
import { refuseProfileAtDefaultHome } from './claude-profile-hook-target'
import {
  getConfigPath,
  getManagedScriptPath,
  getStatusLineScriptFileName,
  getStatusLineSlotState,
  hasSameManagedHookInvocation,
  type ClaudeCompatibleHookSettings
} from './hook-settings'
import {
  getLegacyManagedEventHookForms,
  getNativeManagedEventHookForms
} from './claude-managed-event-hook'
import { claudeManagedHookForms } from './claude-async-permission-request'
import {
  getClaudeManagedHookPlan,
  OPENCLAUDE_MANAGED_HOOK_PLAN,
  type ClaudeManagedHookPlan
} from './claude-managed-hook-events'

export type ClaudeHookServiceOptions = {
  agent: AgentHookTarget
  displayName: string
  settings: ClaudeCompatibleHookSettings
  source?: AgentHookSource
  hookPlan?: ClaudeManagedHookPlan
}

export type ClaudeHookInstallOptions = {
  claudeVersion?: string
  spoolClaudeToolEvents?: boolean
}

export type ClaudeHookTargetOptions = ClaudeHookInstallOptions & {
  configDir?: string
}

export function usesWindowsClaudeHookEntry(options: ClaudeHookServiceOptions): boolean {
  return process.platform === 'win32' && options.agent === 'claude'
}

// Claude version-gates hook events; compatible CLIs use their own fixed plans.
export function resolveClaudeManagedHookPlan(
  serviceOptions: ClaudeHookServiceOptions,
  installOptions: ClaudeHookInstallOptions
): ClaudeManagedHookPlan {
  return serviceOptions.agent === 'claude'
    ? getClaudeManagedHookPlan(installOptions.claudeVersion)
    : (serviceOptions.hookPlan ?? OPENCLAUDE_MANAGED_HOOK_PLAN)
}

export function unparsableClaudeHookSettings(
  options: ClaudeHookServiceOptions,
  configPath: string,
  unparsable?: boolean
): AgentHookInstallStatus {
  return hooksJsonErrorStatus(
    options.agent,
    configPath,
    `Could not parse ${options.displayName} settings.json`,
    unparsable
  )
}

export function readClaudeHookStatus(
  serviceOptions: ClaudeHookServiceOptions,
  options: ClaudeHookTargetOptions = {}
): AgentHookInstallStatus {
  const refused = refuseProfileAtDefaultHome(serviceOptions, options.configDir)
  if (refused) {
    return refused
  }
  const configPath = getConfigPath(serviceOptions.settings, options.configDir)
  const scriptPath = getManagedScriptPath(serviceOptions.settings)
  const statusLineFileName = getStatusLineScriptFileName(serviceOptions.settings)
  const { config, unparsable } = readHooksJsonWithRaw(configPath)
  if (!config) {
    return unparsableClaudeHookSettings(serviceOptions, configPath, unparsable)
  }

  const nativeExePath = getInstalledNativeHookExecutablePath()
  const usesWindowsEntry = usesWindowsClaudeHookEntry(serviceOptions)
  const events = resolveClaudeManagedHookPlan(serviceOptions, options).install.map(
    (event) => event.eventName
  )
  const missing: string[] = []
  let presentCount = 0
  let nativePresent = false
  let legacyPresent = false
  let legacyExeMatched = false
  for (const eventName of events) {
    const definitions = config.hooks?.[eventName]
    const hooks = Array.isArray(definitions)
      ? definitions.flatMap((definition) =>
          Array.isArray(definition.hooks) ? definition.hooks : []
        )
      : []
    const legacyForms = claudeManagedHookForms(
      eventName,
      getLegacyManagedEventHookForms(eventName, scriptPath, serviceOptions.settings, nativeExePath)
    )
    const nativeForms = claudeManagedHookForms(
      eventName,
      getNativeManagedEventHookForms(eventName, scriptPath, serviceOptions.settings, nativeExePath)
    )
    const matchedLegacy = legacyForms.filter((expected) =>
      hooks.some((hook) => hasSameManagedHookInvocation(hook, expected))
    )
    const matchedNative = nativeForms.some((expected) =>
      hooks.some((hook) => hasSameManagedHookInvocation(hook, expected))
    )
    if (matchedLegacy.length > 0) {
      legacyPresent = true
      if (matchedLegacy.some((form) => Array.isArray(form.args) && form.args.length > 0)) {
        legacyExeMatched = true
      }
    }
    if (matchedNative) {
      nativePresent = true
    }
    if (matchedLegacy.length === 0 && !matchedNative) {
      missing.push(eventName)
    } else {
      presentCount += 1
    }
  }

  if (serviceOptions.agent === 'claude') {
    const statusLine = config.statusLine
    if (
      isPlainObject(statusLine) &&
      typeof statusLine.command === 'string' &&
      getStatusLineSlotState(config, statusLineFileName) === 'managed' &&
      isNativeHookCommand(statusLine.command)
    ) {
      nativePresent = true
    }
  }
  let state: AgentHookInstallState =
    missing.length === 0 ? 'installed' : presentCount === 0 ? 'not_installed' : 'partial'
  let detail = state === 'partial' ? `Managed hook missing for events: ${missing.join(', ')}` : null
  if (state === 'installed') {
    if (nativePresent && !existsSync(nativeExePath)) {
      state = 'partial'
      detail = 'Managed native hook executable is missing'
    } else if (
      usesWindowsEntry &&
      legacyPresent &&
      (!existsSync(scriptPath) || !existsSync(getWindowsClaudeHookPayloadPath(scriptPath)))
    ) {
      state = 'partial'
      detail = 'Managed Claude hook script is missing'
    } else if (usesWindowsEntry && legacyExeMatched && !existsSync(nativeExePath)) {
      state = 'partial'
      detail = 'Managed Claude hook executable is missing'
    }
  }
  const status = {
    agent: serviceOptions.agent,
    state,
    configPath,
    managedHooksPresent: presentCount > 0,
    detail
  }
  return usesWindowsEntry && legacyPresent
    ? getWindowsClaudeHookFileStatus(status, scriptPath, false)
    : status
}
