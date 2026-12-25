import { getSharedManagedScriptPath } from '../../agent-hooks/installation/scripts/managed-hook-script-path'
import { getNativeHookAgent } from '../../agent-hooks/installation/commands/windows-native-hook-executable'
import {
  buildNativeHookCommand,
  buildWindowsRuntimeHomeNativeHookCommand
} from '../../agent-hooks/installation/commands/native-hook-command'
import { wrapWindowsDirectCmdHookCommand } from '../../agent-hooks/installation/commands/windows-direct-cmd-hook-command'

export type ClaudeCompatibleHookSettings = {
  configDirName: '.claude' | '.openclaude' | '.qoder' | '.qoder-cn' | '.qwen' | '.codebuddy'
  scriptBaseName:
    | 'claude-hook'
    | 'openclaude-hook'
    | 'qoder-hook'
    | 'qoder-cn-hook'
    | 'qwen-code-hook'
    | 'codebuddy-hook'
  usesWindowsCompatLauncher: boolean
  windowsHookShell?: 'powershell'
  /** For agents whose CLI relocates its global settings away from ~/<configDirName>. */
  defaultConfigDir?: () => string
}

export const CLAUDE_HOOK_SETTINGS: ClaudeCompatibleHookSettings = {
  configDirName: '.claude',
  scriptBaseName: 'claude-hook',
  usesWindowsCompatLauncher: true
}

export const OPENCLAUDE_HOOK_SETTINGS: ClaudeCompatibleHookSettings = {
  configDirName: '.openclaude',
  scriptBaseName: 'openclaude-hook',
  usesWindowsCompatLauncher: false
}

/** Exec form (`args`) needs Claude support; `unguarded` names the exec form earlier builds wrote. */
export type NativeHookFormOptions = { execForm?: boolean; unguarded?: boolean }

export function getStatusLineScriptBaseName(settings = CLAUDE_HOOK_SETTINGS): string {
  return settings.scriptBaseName.replace(/-hook$/, '-statusline')
}

export function getStatusLineScriptFileName(settings = CLAUDE_HOOK_SETTINGS): string {
  return process.platform === 'win32'
    ? `${getStatusLineScriptBaseName(settings)}.cmd`
    : getPosixStatusLineScriptFileName(settings)
}

export function getPosixStatusLineScriptFileName(settings = CLAUDE_HOOK_SETTINGS): string {
  return `${getStatusLineScriptBaseName(settings)}.sh`
}

export function getStatusLineScriptPath(settings = CLAUDE_HOOK_SETTINGS): string {
  return getSharedManagedScriptPath(getStatusLineScriptFileName(settings))
}

export function getStatusLineInstallMarkerPath(settings = CLAUDE_HOOK_SETTINGS): string {
  return getSharedManagedScriptPath(`${getStatusLineScriptBaseName(settings)}.installed`)
}

export function getNativeStatusLineCommand(
  settings = CLAUDE_HOOK_SETTINGS,
  nativeExePath: string
): string {
  const agent = getStatusLineScriptBaseName(settings)
  // Unsafe paths keep runtime HOME, as the script did, to avoid per-tick PowerShell spawns.
  return process.platform === 'win32' && !wrapWindowsDirectCmdHookCommand(nativeExePath)
    ? buildWindowsRuntimeHomeNativeHookCommand(agent)
    : buildNativeHookCommand(nativeExePath, agent)
}

export function getManagedScriptFileName(settings = CLAUDE_HOOK_SETTINGS): string {
  return process.platform === 'win32'
    ? `${settings.scriptBaseName}.cmd`
    : getPosixManagedScriptFileName(settings)
}

export function getPosixManagedScriptFileName(settings = CLAUDE_HOOK_SETTINGS): string {
  return `${settings.scriptBaseName}.sh`
}

export function getManagedScriptPath(settings = CLAUDE_HOOK_SETTINGS): string {
  return getSharedManagedScriptPath(getManagedScriptFileName(settings))
}

export function getRemoteConfigPath(remoteHome: string, settings = CLAUDE_HOOK_SETTINGS): string {
  return `${remoteHome.replace(/\/$/, '')}/${settings.configDirName}/settings.json`
}

export function getHookAgentName(settings = CLAUDE_HOOK_SETTINGS): string {
  return getNativeHookAgent(settings.scriptBaseName)
}
