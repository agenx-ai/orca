import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { ParseError } from 'jsonc-parser'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { hooksJsonErrorStatus } from '../agent-hooks/installation/configuration/hooks-json-read'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  getZCodeAppCliSettingsPath,
  getZCodeConfigPath,
  isZCodeHooksEnabled,
  readManagedZCodeHookEvents,
  readNativeZCodeHookEvents,
  ZCODE_HOOK_EVENTS,
  type ZCodeConfig
} from './hook-settings'
import { readZCodeConfigSource, type ZCodeConfigSource } from './hook-config-json'

export function zcodeHookError(configPath: string, detail: string): AgentHookInstallStatus {
  return { agent: 'zcode', state: 'error', configPath, managedHooksPresent: false, detail }
}

export function buildZCodeHookStatus(
  config: ZCodeConfig,
  configPath: string,
  scriptFileName: string
): AgentHookInstallStatus {
  const base = { agent: 'zcode' as const, configPath }
  const present = readManagedZCodeHookEvents(config, scriptFileName)
  const nativePresent = readNativeZCodeHookEvents(config).size > 0
  const missing = ZCODE_HOOK_EVENTS.filter((event) => !present.has(event))
  // ZCode defaults hooks off; require enabled as well as registered events.
  const hooksEnabled = isZCodeHooksEnabled(config)

  if (missing.length === 0 && hooksEnabled) {
    if (nativePresent && !existsSync(getInstalledNativeHookExecutablePath())) {
      return {
        ...base,
        state: 'partial',
        managedHooksPresent: true,
        detail: 'Managed native hook executable is missing'
      }
    }
    return { ...base, state: 'installed', managedHooksPresent: true, detail: null }
  }
  if (present.size === 0) {
    return { ...base, state: 'not_installed', managedHooksPresent: false, detail: null }
  }
  const reasons = [
    missing.length > 0 ? `events: ${missing.join(', ')}` : '',
    hooksEnabled ? '' : '`hooks.enabled` is false, so ZCode runs no hooks'
  ].filter(Boolean)
  return { ...base, state: 'partial', managedHooksPresent: true, detail: reasons.join('; ') }
}

/** Null source means the file exists but could not be read or parsed. */
export type ZCodeHookFile = {
  path: string
  source: ZCodeConfigSource | null
  readError?: string
  unparsable?: boolean
}

// zcode-app-cli creates setting.json on first launch and migrates config.json into it; a stub would pre-empt that.
export function withExistingSettingsFile(
  config: ZCodeHookFile,
  settings: ZCodeHookFile
): ZCodeHookFile[] {
  return settings.source?.text === null || settings.path === config.path
    ? [config]
    : [config, settings]
}

export function readLocalHookFiles(): ZCodeHookFile[] {
  const read = (path: string): ZCodeHookFile => {
    const errors: ParseError[] = []
    const source = readZCodeConfigSource(path, errors)
    return { path, source, unparsable: errors.length > 0 }
  }
  return withExistingSettingsFile(read(getZCodeConfigPath()), read(getZCodeAppCliSettingsPath()))
}

export function readHookFileStatus(
  { path, source, unparsable }: ZCodeHookFile,
  scriptFileName: string
): AgentHookInstallStatus {
  return source
    ? buildZCodeHookStatus(source.config, path, scriptFileName)
    : hooksJsonErrorStatus('zcode', path, `Could not read ZCode ${basename(path)}`, unparsable)
}

// Upstream ZCode and zcode-app-cli each read only their own file, so both must carry the hooks.
function combineHookFilePair(
  config: AgentHookInstallStatus,
  settings: AgentHookInstallStatus
): AgentHookInstallStatus {
  // Either file carrying hooks must keep uninstall cleanup in play, even if the other is broken.
  const managedHooksPresent = config.managedHooksPresent || settings.managedHooksPresent
  if (config.state === 'error' || config.state === settings.state) {
    return { ...config, managedHooksPresent }
  }
  if (settings.state === 'error') {
    return { ...settings, managedHooksPresent }
  }
  const incomplete =
    config.state === 'partial' || settings.state === 'installed' ? config : settings
  return {
    ...incomplete,
    state: 'partial',
    managedHooksPresent: true,
    detail: incomplete.detail ?? 'Orca hooks are missing from this file'
  }
}

// Lists every file Orca edits so status and the uninstall plan disclose setting.json too.
export function combineHookFileStatuses(
  statuses: AgentHookInstallStatus[]
): AgentHookInstallStatus {
  const combined = statuses.reduce(combineHookFilePair)
  const additionalConfigPaths = statuses
    .map((status) => status.configPath)
    .filter((path) => path !== combined.configPath)
  return additionalConfigPaths.length > 0 ? { ...combined, additionalConfigPaths } : combined
}
