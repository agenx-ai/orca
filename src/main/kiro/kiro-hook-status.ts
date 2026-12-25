import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { parseJsonWithoutByteOrderMark } from '../../shared/text/byte-order-mark'
import {
  hooksJsonErrorStatus,
  isPlainObject
} from '../agent-hooks/installation/configuration/hooks-json-read'
import {
  getKiroLegacyManagedCommandMatcher,
  getKiroManagedCommandMatcher,
  getKiroNativeManagedCommandMatcher,
  isKiroAgentConfigFileName,
  isKiroHooksConfigSupported,
  KIRO_HOOK_EVENTS,
  readManagedKiroHookEvents
} from './hook-settings'
import { withKiroStandaloneHooksStatus } from './standalone-hooks'

export function noAgentsDetail(agentsDir: string): string {
  return `No custom Kiro agents in ${agentsDir}. On Kiro's V2 engine the built-in default agent cannot carry hooks; create one with \`kiro-cli agent create\` and make it the default so Orca can track Kiro's status`
}

export type AgentFileRead =
  | { fileName: string; config: Record<string, unknown> }
  | { fileName: string; error: string; unparsable?: boolean }

export function kiroHookStatus(
  configPath: string,
  state: AgentHookInstallState,
  detail: string | null,
  managedHooksPresent = false
): AgentHookInstallStatus {
  return { agent: 'kiro', state, configPath, managedHooksPresent, detail }
}

export function parseAgentConfig(fileName: string, text: string): AgentFileRead {
  try {
    const parsed: unknown = parseJsonWithoutByteOrderMark(text)
    if (!isPlainObject(parsed)) {
      return { fileName, error: 'not a JSON object' }
    }
    if (!isKiroHooksConfigSupported(parsed)) {
      return { fileName, error: 'unsupported hooks structure' }
    }
    return { fileName, config: parsed }
  } catch {
    return { fileName, error: 'not valid JSON', unparsable: true }
  }
}

/** null when the directory itself cannot be read; [] when it does not exist. */
export function readLocalAgentFiles(agentsDir: string): AgentFileRead[] | null {
  let fileNames: string[]
  try {
    fileNames = readdirSync(agentsDir).filter(isKiroAgentConfigFileName).sort()
  } catch (error) {
    return isDefinitiveAbsence(error) ? [] : null
  }
  return fileNames.map((fileName) => {
    try {
      return parseAgentConfig(fileName, readFileSync(join(agentsDir, fileName), 'utf-8'))
    } catch {
      return { fileName, error: 'could not be read' }
    }
  })
}

export function analyzeAgentFiles(
  agentsDir: string,
  files: AgentFileRead[]
): { status: AgentHookInstallStatus; nativePresent: boolean; legacyPresent: boolean } {
  if (files.length === 0) {
    return {
      status: kiroHookStatus(agentsDir, 'not_installed', noAgentsDetail(agentsDir)),
      nativePresent: false,
      legacyPresent: false
    }
  }
  const isManaged = getKiroManagedCommandMatcher()
  const isNative = getKiroNativeManagedCommandMatcher()
  const isLegacy = getKiroLegacyManagedCommandMatcher()
  const problems: string[] = []
  let managedHooksPresent = false
  let nativePresent = false
  let legacyPresent = false
  let complete = 0
  for (const file of files) {
    if ('error' in file) {
      problems.push(`${file.fileName} is ${file.error}`)
      continue
    }
    const present = readManagedKiroHookEvents(file.config, isManaged)
    if (present.size > 0) {
      managedHooksPresent = true
      if (readManagedKiroHookEvents(file.config, isNative).size > 0) {
        nativePresent = true
      }
      if (readManagedKiroHookEvents(file.config, isLegacy).size > 0) {
        legacyPresent = true
      }
    }
    const missing = KIRO_HOOK_EVENTS.filter((event) => !present.has(event))
    if (missing.length === 0) {
      complete += 1
    } else if (present.size > 0) {
      problems.push(`${file.fileName} is missing managed hooks for: ${missing.join(', ')}`)
    } else {
      problems.push(`${file.fileName} has no Orca hooks`)
    }
  }
  if (problems.length === 0) {
    return {
      status: kiroHookStatus(agentsDir, 'installed', null, true),
      nativePresent,
      legacyPresent
    }
  }
  if (!managedHooksPresent && complete === 0) {
    return {
      status: kiroHookStatus(
        agentsDir,
        files.some((file) => 'error' in file) ? 'error' : 'not_installed',
        problems.join('; ')
      ),
      nativePresent,
      legacyPresent
    }
  }
  return {
    status: kiroHookStatus(agentsDir, 'partial', problems.join('; '), managedHooksPresent),
    nativePresent,
    legacyPresent
  }
}

export function buildStatus(agentsDir: string, files: AgentFileRead[]): AgentHookInstallStatus {
  return analyzeAgentFiles(agentsDir, files).status
}

export function combineLocalStatus(
  agentsDir: string,
  files: AgentFileRead[] | null,
  standalone: AgentHookInstallStatus
): AgentHookInstallStatus {
  const primary =
    files === null
      ? kiroHookStatus(agentsDir, 'error', 'Could not read the Kiro agents directory')
      : buildStatus(agentsDir, files)
  if (primary.state === 'error' && primary.detail) {
    const failures = files?.filter((file) => 'error' in file) ?? []
    const unparsable = failures.length > 0 && failures.every((file) => file.unparsable)
    const path = unparsable ? join(agentsDir, failures[0].fileName) : agentsDir
    const error = hooksJsonErrorStatus('kiro', path, primary.detail, unparsable)
    return withKiroStandaloneHooksStatus(error, standalone)
  }
  return withKiroStandaloneHooksStatus(primary, standalone)
}
