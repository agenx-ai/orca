import { existsSync, readFileSync } from 'node:fs'
import type { ParseError } from 'jsonc-parser'

import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { hooksJsonErrorStatus } from '../agent-hooks/installation/configuration/hooks-json-read'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  getMuseManagedCommandMatcher,
  getMuseNativeManagedCommandMatcher,
  MUSE_HOOK_EVENTS,
  readManagedMuseHookEvents
} from './hook-settings'
import { MUSE_MANAGED_HOOK_ENV_VARS, parseMuseSettingsText } from './hook-config-json'

export function settingsError(configPath: string, errors: ParseError[]): AgentHookInstallStatus {
  return hooksJsonErrorStatus(
    'muse',
    configPath,
    'Could not read Muse settings.json',
    errors.length > 0
  )
}

export function readManagedHooksFile(managedHooksPath: string): string | null {
  if (!existsSync(managedHooksPath)) {
    return ''
  }
  try {
    return readFileSync(managedHooksPath, 'utf-8')
  } catch {
    return null
  }
}

export function buildMuseHookStatus(
  config: Record<string, unknown>,
  pointer: string | undefined,
  managedHooksPath: string,
  managedText: string | null,
  configPath: string
): AgentHookInstallStatus {
  const base = { agent: 'muse' as const, configPath }
  if (managedText === null) {
    return {
      ...base,
      state: 'error',
      managedHooksPresent: false,
      detail: 'Could not read Orca managed hooks file'
    }
  }
  if (pointer !== managedHooksPath) {
    return {
      ...base,
      state: 'not_installed',
      managedHooksPresent: false,
      detail:
        pointer === undefined
          ? null
          : `managed_hooks_path points at ${pointer}, not the Orca managed hooks file`
    }
  }
  const parsed = parseMuseSettingsText(managedText, 'Orca managed Muse hooks')
  const present = readManagedMuseHookEvents(parsed, getMuseManagedCommandMatcher())
  const nativePresent =
    readManagedMuseHookEvents(parsed, getMuseNativeManagedCommandMatcher()).size > 0
  const missing = MUSE_HOOK_EVENTS.filter((event) => !present.has(event))
  const configuredEnv = Array.isArray(config.managed_hooks_env_vars)
    ? config.managed_hooks_env_vars.filter((value): value is string => typeof value === 'string')
    : []
  const missingEnv = MUSE_MANAGED_HOOK_ENV_VARS.filter((name) => !configuredEnv.includes(name))
  let state: AgentHookInstallState
  let detail: string | null
  if (missing.length === 0 && missingEnv.length === 0) {
    state = 'installed'
    detail = null
  } else if (present.size === 0) {
    state = 'not_installed'
    detail = null
  } else {
    state = 'partial'
    detail = [
      missing.length > 0 ? `events: ${missing.join(', ')}` : null,
      missingEnv.length > 0 ? `environment variables: ${missingEnv.join(', ')}` : null
    ]
      .filter(Boolean)
      .join('; ')
  }
  if (
    state === 'installed' &&
    nativePresent &&
    !existsSync(getInstalledNativeHookExecutablePath())
  ) {
    state = 'partial'
    detail = 'Managed native hook executable is missing'
  }
  return { ...base, state, managedHooksPresent: present.size > 0, detail }
}
