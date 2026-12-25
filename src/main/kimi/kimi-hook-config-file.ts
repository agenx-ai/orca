import {
  copyFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { rethrowFileWriteError } from '../filesystem/file-write-error'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AgentHookInstallState,
  AgentHookInstallStatus
} from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { KIMI_HOOK_EVENTS, inspectManagedKimiHooks } from './kimi-hook-config-toml'
import { isManagedKimiCommand } from './kimi-hook-script'

// Honor the same KIMI_CODE_HOME as the CLI and session scanner.
function getKimiHome(): string {
  return process.env.KIMI_CODE_HOME?.trim() || join(homedir(), '.kimi-code')
}

export function getKimiConfigPath(): string {
  return join(getKimiHome(), 'config.toml')
}

export const UNMERGEABLE_CONFIG_DETAIL =
  "Could not add Orca's [[hooks]] without making Kimi config.toml invalid. Remove the inline `hooks = [...]` line from config.toml or convert it to [[hooks]] tables, then restart Orca."

/** Empty means missing; null means unreadable and must surface an error. */
export function readConfigToml(configPath: string): string | null {
  if (!existsSync(configPath)) {
    return ''
  }
  try {
    return readFileSync(configPath, 'utf-8')
  } catch {
    return null
  }
}

// An open value can hide an older block or swallow a new one until the file is repaired.
export function checkedKimiConfig(
  configPath: string,
  text: string | null,
  location: 'local' | 'remote'
): { text: string; events: Set<string> } | AgentHookInstallStatus {
  const hooks = text === null ? null : inspectManagedKimiHooks(text, isManagedKimiCommand)
  if (text !== null && hooks?.complete && !hooks.unsafe) {
    return { text, events: hooks.events }
  }
  return {
    agent: 'kimi',
    state: 'error',
    configPath,
    managedHooksPresent: hooks?.present ?? false,
    ...(location === 'local' && !hooks?.unsafe ? { failureKind: hooks ? 'parse' : 'read' } : {}),
    detail:
      text === null
        ? 'Could not read Kimi config.toml'
        : hooks?.unsafe
          ? 'Could not safely update a hand-edited Orca hook. Check its [[hooks]] table in config.toml.'
          : 'Could not verify Kimi hooks. Close the unfinished string or array in config.toml and try again.'
  }
}

// Atomic replacement protects interrupted writes; a rolling backup permits recovery.
export function writeConfigToml(configPath: string, text: string): void {
  const dir = dirname(configPath)
  mkdirSync(dir, { recursive: true })
  // Atomic rename gives the config the temp file's mode.
  let mode = 0o600
  if (existsSync(configPath)) {
    try {
      if (readFileSync(configPath, 'utf-8') === text) {
        return
      }
    } catch {}
    try {
      mode = statSync(configPath).mode & 0o777
    } catch (error) {
      // Concurrent deletion leaves no mode to preserve; other errors must propagate.
      if (!isDefinitiveAbsence(error)) {
        throw error
      }
    }
  }
  const tmpPath = join(dir, `.${Date.now()}-${randomUUID()}.tmp`)
  try {
    writeFileSync(tmpPath, text, { encoding: 'utf-8', mode: 0o600 })
    chmodSync(tmpPath, mode)
    if (existsSync(configPath)) {
      copyFileSync(configPath, `${configPath}.bak`)
    }
    renameSync(tmpPath, configPath)
  } catch (error) {
    rethrowFileWriteError(error, configPath)
  } finally {
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath)
      } catch {
        // best effort
      }
    }
  }
}

export function buildKimiHookStatus(
  present: Set<string>,
  configPath: string
): AgentHookInstallStatus {
  const missing = KIMI_HOOK_EVENTS.filter((event) => !present.has(event))
  let state: AgentHookInstallState
  let detail: string | null
  if (missing.length === 0) {
    state = 'installed'
    detail = null
  } else if (present.size === 0) {
    state = 'not_installed'
    detail = null
  } else {
    state = 'partial'
    detail = `Managed hook missing for events: ${missing.join(', ')}`
  }
  return { agent: 'kimi', state, configPath, managedHooksPresent: present.size > 0, detail }
}
