import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'

export type HookService = {
  getStatus: () => AgentHookInstallStatus | Promise<AgentHookInstallStatus>
  install: () => AgentHookInstallStatus | Promise<AgentHookInstallStatus>
  refreshManagedScripts: () => Promise<void>
  remove: () => AgentHookInstallStatus | Promise<AgentHookInstallStatus>
}

export type AgentCase = {
  name: string
  service: HookService
  base: string
  setupUserConfig: () => void
  configPaths: () => string[]
  marker: string
  refreshMarkers?: string[]
  afterLegacyInstall?: () => void
}

export const agentHooksDir = (): string => join(homedir(), '.orca', 'agent-hooks')
export const nativeBinaryPath = (): string =>
  join(agentHooksDir(), process.platform === 'win32' ? 'orca-agent-hook.exe' : 'orca-agent-hook')
export const legacyScriptPath = (base: string): string =>
  join(agentHooksDir(), `${base}-hook${process.platform === 'win32' ? '.cmd' : '.sh'}`)

export function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

export function writeJson(path: string, value: unknown): void {
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

export function readText(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}
