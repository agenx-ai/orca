import { homedir } from 'node:os'
import { join } from 'node:path'
import { quotePosixShell } from '../../shared/shell/launch/shell-argument-quoting'
import {
  buildPosixNativeHookCommand,
  buildWindowsNativeHookCommand
} from '../agent-hooks/installation/commands/native-hook-command'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsGuardedBatchHookCommand } from '../agent-hooks/installation/commands/windows-guarded-cmd-hook-command'
import { HOOK_PARENT_CAPTURE } from '../agent-hooks/installation/scripts/hook-process-capture'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { ANTIGRAVITY_EVENTS, getAntigravityNoOpStdout, type AntigravityEvent } from './hook-events'

export function getAntigravityHookConfigPath(): string {
  return join(homedir(), '.gemini', 'config', 'hooks.json')
}

export function getAntigravityManagedScriptPath(): string {
  const fileName = process.platform === 'win32' ? 'antigravity-hook.cmd' : 'antigravity-hook.sh'
  return getSharedManagedScriptPath(fileName)
}

export function getAntigravityWindowsWrapperScriptPath(event: AntigravityEvent): string {
  return getSharedManagedScriptPath(event.windowsWrapperFileName)
}

export function getAntigravityLegacyHookFilePaths(): string[] {
  return [
    getSharedManagedScriptPath('antigravity-hook.sh'),
    getSharedManagedScriptPath('antigravity-hook.cmd'),
    ...ANTIGRAVITY_EVENTS.map((event) => getSharedManagedScriptPath(event.windowsWrapperFileName)),
    getSharedManagedScriptPath('antigravity-hook-post.cjs'),
    getSharedManagedScriptPath('antigravity-tui-state.sh'),
    getSharedManagedScriptPath('antigravity-tui-state.cmd')
  ]
}

export function getAntigravityNativeCommand(
  event: AntigravityEvent,
  nativeExePath: string
): string {
  const args = [event.eventName]
  const fallbackStdout = getAntigravityNoOpStdout(event.eventName)
  if (process.platform === 'win32') {
    return buildWindowsNativeHookCommand(nativeExePath, 'antigravity', { args, fallbackStdout })
  }
  // ACP hosts tokenize the command into argv; the shell must be the executable, not `[`.
  return `/bin/sh -c ${quotePosixShell(buildPosixNativeHookCommand('antigravity', { args, fallbackStdout, stdinMayStayOpen: true }))}`
}

export function getAntigravityPosixManagedCommand(
  scriptPath: string,
  event: AntigravityEvent
): string {
  const command = wrapPosixHookCommand(
    scriptPath,
    { ORCA_ANTIGRAVITY_EVENT: event.eventName },
    { fallbackStdout: getAntigravityNoOpStdout(event.eventName), stdinMayStayOpen: true }
  )
  // ACP hosts tokenize the command into argv; the shell must be the executable, not `if`.
  return `/bin/sh -c ${quotePosixShell(`${HOOK_PARENT_CAPTURE}${command}`)}`
}

export function getAntigravityManagedCommand(
  scriptPath: string,
  event: AntigravityEvent,
  nativeExePath: string | null = null
): string {
  if (nativeExePath) {
    return getAntigravityNativeCommand(event, nativeExePath)
  }
  if (process.platform === 'win32') {
    return wrapWindowsGuardedBatchHookCommand(getAntigravityWindowsWrapperScriptPath(event), {
      fallbackStdout: getAntigravityNoOpStdout(event.eventName),
      stdinMayStayOpen: true
    })
  }
  return getAntigravityPosixManagedCommand(scriptPath, event)
}
