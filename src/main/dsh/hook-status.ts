import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import { hookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import { isDshPatchFileUnappendable, readManagedDshHooksConfigPath } from './dsh-home-patch'
import { describeDshProfilesMissingHookPackages } from './dsh-hook-packages'
import {
  DSH_HOOK_EVENTS,
  getDshHome,
  getDshManagedCommandMatcher,
  getDshNativeManagedCommandMatcher,
  readManagedDshHookEvents
} from './hook-settings'

export const FLOW_STYLE_DETAIL =
  'The DSH home patch is a flow-style sequence ([…]); rewrite it as a block sequence (one `- ` entry per line) so Orca can add its hooks without breaking it'

export function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function dshHookStatus(
  configPath: string,
  state: AgentHookInstallState,
  detail: string | null,
  managedHooksPresent = false
): AgentHookInstallStatus {
  return { agent: 'dsh', state, configPath, managedHooksPresent, detail }
}

export function unreadableDshPatch(configPath: string): AgentHookInstallStatus {
  return {
    ...dshHookStatus(configPath, 'error', 'Could not read the DSH home patch file'),
    failureKind: 'read'
  }
}

export async function buildDshHookStatus(
  patchText: string,
  managedHooksPath: string,
  managedText: string | null,
  configPath: string
): Promise<AgentHookInstallStatus> {
  if (managedText === null) {
    return dshHookStatus(configPath, 'error', 'Could not read Orca managed hooks file')
  }
  // Check refusal first: an absent managed pointer would otherwise hide the actionable error.
  if (isDshPatchFileUnappendable(patchText)) {
    return dshHookStatus(configPath, 'error', FLOW_STYLE_DETAIL)
  }
  const pointer = readManagedDshHooksConfigPath(patchText)
  if (pointer !== managedHooksPath) {
    return dshHookStatus(
      configPath,
      'not_installed',
      pointer === undefined
        ? null
        : `The Orca patch block points at ${pointer}, not the Orca managed hooks file`
    )
  }
  const parsed = parseJsonOrNull(managedText)
  const present = readManagedDshHookEvents(parsed, getDshManagedCommandMatcher())
  const nativePresent =
    readManagedDshHookEvents(parsed, getDshNativeManagedCommandMatcher()).size > 0
  const missing = DSH_HOOK_EVENTS.filter((event) => !present.has(event))
  if (missing.length === 0) {
    // Orca's files alone do not activate the row: DSH must also load the package it names.
    const packagesDetail = await describeDshProfilesMissingHookPackages(getDshHome())
    if (
      packagesDetail === null &&
      nativePresent &&
      !(await hookPathExists(getInstalledNativeHookExecutablePath()))
    ) {
      return dshHookStatus(configPath, 'partial', 'Managed native hook executable is missing', true)
    }
    return dshHookStatus(
      configPath,
      packagesDetail === null ? 'installed' : 'partial',
      packagesDetail,
      true
    )
  }
  return present.size === 0
    ? dshHookStatus(configPath, 'not_installed', null)
    : dshHookStatus(
        configPath,
        'partial',
        `Managed hook missing for events: ${missing.join(', ')}`,
        true
      )
}
