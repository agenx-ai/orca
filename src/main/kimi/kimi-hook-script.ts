import { buildWindowsAgentHookCurlPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsBatchHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { getInstalledNativeHookExecutablePath } from '../agent-hooks/installation/commands/native-hook-executable'
import {
  buildNativeHookCommand,
  isNativeHookCommand
} from '../agent-hooks/installation/commands/native-hook-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'
import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'

// Kimi uses cmd.exe on Windows and sh elsewhere; Git Bash is only for its Shell tool.
export const POSIX_SCRIPT_FILE_NAME = 'kimi-hook.sh'
export const WINDOWS_SCRIPT_FILE_NAME = 'kimi-hook.cmd'

// Share ownership across status/install/remove/orphan recovery, including legacy .sh entries on Windows.
export const isManagedKimiCommand = createManagedCommandMatcher(POSIX_SCRIPT_FILE_NAME)

export function isManagedKimiNativeCommand(command: string | undefined): boolean {
  return (
    typeof command === 'string' && isManagedKimiCommand(command) && isNativeHookCommand(command)
  )
}

export function isManagedKimiLegacyCommand(command: string | undefined): boolean {
  return (
    typeof command === 'string' && isManagedKimiCommand(command) && !isNativeHookCommand(command)
  )
}

export function getKimiLegacyScriptPaths(): string[] {
  return ['kimi-hook.sh', 'kimi-hook.cmd', 'kimi-hook.ps1'].map(getSharedManagedScriptPath)
}

export function getKimiNativeExecutablePath(): string {
  return getInstalledNativeHookExecutablePath()
}

export function getKimiNativeCommand(exePath: string): string {
  return buildNativeHookCommand(exePath, 'kimi')
}

export function getKimiManagedScriptPath(): string {
  return getSharedManagedScriptPath(
    process.platform === 'win32' ? WINDOWS_SCRIPT_FILE_NAME : POSIX_SCRIPT_FILE_NAME
  )
}

export function getManagedCommand(scriptPath: string): string {
  return process.platform === 'win32'
    ? wrapWindowsBatchHookCommand(scriptPath)
    : wrapPosixHookCommand(scriptPath)
}

export function getKimiManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      // Refresh endpoint credentials for PTYs surviving an Orca restart.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookCurlPostCommand('kimi'),
      'exit /b 0',
      ''
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    ...buildPosixHookPayloadCapture(),
    ...buildPosixHookSpoolLines('kimi'),
    // Refresh endpoint credentials for PTYs surviving an Orca restart.
    'if [ -n "$ORCA_AGENT_HOOK_ENDPOINT" ] && [ -r "$ORCA_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$ORCA_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$ORCA_AGENT_HOOK_PORT" ] || [ -z "$ORCA_AGENT_HOOK_TOKEN" ] || [ -z "$ORCA_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Form fields preserve arbitrary path text; stdin and curl -K keep payloads and tokens off argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/kimi',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${ORCA_PANE_KEY}',
        'tabId=${ORCA_TAB_ID}',
        'worktreeId=${ORCA_WORKTREE_ID}',
        'env=${ORCA_AGENT_HOOK_ENV}',
        'version=${ORCA_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
