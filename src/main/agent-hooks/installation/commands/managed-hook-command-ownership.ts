import { isOrcaPosixCondition, unquoteSinglePosixToken } from './posix-condition-clauses'
import { POSIX_HOOK_ASYNC_FLAG } from './posix-hook-command'
import { HOOK_PARENT_CAPTURE } from '../scripts/hook-process-capture'
import {
  isManagedNativeExecutableCommand,
  isManagedPosixGuardedNativeCommand,
  isManagedScriptPathValue,
  isOrcaPosixFallback,
  NATIVE_EXE_SUFFIX
} from './managed-hook-command-native-ownership'
import {
  isManagedPowerShellEncodedCommand,
  isManagedPowerShellScript,
  isManagedWindowsCmdCommand
} from './managed-hook-command-windows-ownership'

export { isManagedScriptPathValue, NATIVE_EXE_SUFFIX }

const DIRECT_POSIX_SHELL_PREFIX = /^(?:\/bin\/sh|sh|bash)[ \t]+/
const SIMPLE_ENV_ASSIGNMENT =
  /^[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'(?:\\''[^']*')*|"[^"\r\n`$]*"|[^\s;&|<>\r\n`"'$]+)[ \t]+/
const POSIX_WRAPPER_LEADING_PREFIXES = [
  new RegExp(`^${escapeRegExp(POSIX_HOOK_ASYNC_FLAG)}`),
  /^:\s+orca-agent-hook-form=\d+;\s*/,
  new RegExp(`^${escapeRegExp(HOOK_PARENT_CAPTURE)}`),
  /^\[ -n "\$\{ORCA_PANE_KEY-[^"\r\n]*" \]\s*\|\|\s*exit 0;\s*/
]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isManagedScriptPath(rawPath: string, scriptNames: ReadonlySet<string>): boolean {
  const unquoted = unquoteSinglePosixToken(rawPath)
  return unquoted !== null && isManagedScriptPathValue(unquoted, scriptNames)
}

function isManagedDirectShellCommand(command: string, scriptNames: ReadonlySet<string>): boolean {
  let rest = command.trim()
  if (rest.startsWith(HOOK_PARENT_CAPTURE)) {
    rest = rest.slice(HOOK_PARENT_CAPTURE.length).trimStart()
  }
  while (SIMPLE_ENV_ASSIGNMENT.test(rest)) {
    rest = rest.replace(SIMPLE_ENV_ASSIGNMENT, '')
  }
  if (rest.endsWith(' || :')) {
    rest = rest.slice(0, -' || :'.length).trimEnd()
  }
  const withoutShell = rest.replace(DIRECT_POSIX_SHELL_PREFIX, '')
  return isManagedScriptPath(withoutShell, scriptNames)
}

function isOrcaRuntimeHomeFallback(fallback: string): boolean {
  const match = fallback
    .trim()
    .match(
      /^case\s+"\$\{OSTYPE-\}"\s+in\s+msys\*\|cygwin\*\|win32\*\)\s+([\s\S]+?)\s+;;\s+\*\)\s+([\s\S]+?)\s+;;\s+esac$/
    )
  return match !== null && isOrcaPosixFallback(match[1]) && isOrcaPosixFallback(match[2])
}

function isOrcaRuntimeHomeWindowsBranch(
  branch: string,
  scriptNames: ReadonlySet<string>,
  agentName: string
): boolean {
  const outer = branch
    .trim()
    .match(
      /^if\s+\[\s+-f\s+("\$\{HOME-\}\/\.orca\/agent-hooks\/[^"]+")\s+\];\s+then\s+case\s+"\$\{HOME-\}"\s+in\s+[\s\S]+?\)\s+if\s+\[\s+-f\s+"\$\{SYSTEMROOT-\}\/System32\/WindowsPowerShell\/v1\.0\/powershell\.exe"\s+\];\s+then\s+([\s\S]+?);\s+else\s+([\s\S]+?);\s+fi\s+;;\s+\*\)\s+("\$\{HOME-\}\/\.orca\/agent-hooks\/[^"]+")\s+;;\s+esac;\s+else\s+([\s\S]+?);\s+fi$/
    )
  return (
    outer !== null &&
    isManagedScriptPath(outer[1], scriptNames) &&
    isManagedPowerShellEncodedCommand(outer[2], scriptNames, agentName) &&
    isOrcaPosixFallback(outer[3]) &&
    isManagedScriptPath(outer[4], scriptNames) &&
    isOrcaPosixFallback(outer[5])
  )
}

function isManagedPosixIfWrapper(command: string, scriptNames: ReadonlySet<string>): boolean {
  const trimmed = command.trim()
  if (!trimmed.startsWith('if ') || !trimmed.endsWith('; fi')) {
    return false
  }
  let rest = trimmed.slice('if '.length, -'; fi'.length)
  let isFirst = true
  let hasManagedBranch = false
  while (rest.length > 0) {
    if (!isFirst && rest.startsWith('; else ')) {
      return hasManagedBranch && isOrcaPosixFallback(rest.slice('; else '.length))
    }
    if (!isFirst) {
      if (!rest.startsWith('; elif ')) {
        return false
      }
      rest = rest.slice('; elif '.length)
    }
    isFirst = false
    const thenIdx = rest.indexOf('; then ')
    if (thenIdx === -1) {
      return false
    }
    const condition = rest.slice(0, thenIdx)
    const afterThen = rest.slice(thenIdx + '; then '.length)
    const nextElif = afterThen.indexOf('; elif ')
    const nextElse = afterThen.indexOf('; else ')
    const nextIdx =
      nextElif !== -1 && (nextElse === -1 || nextElif < nextElse) ? nextElif : nextElse
    const body = nextIdx === -1 ? afterThen : afterThen.slice(0, nextIdx)
    if (
      !isOrcaPosixCondition(condition, (path) => isManagedScriptPath(path, scriptNames)) ||
      !isManagedDirectShellCommand(body, scriptNames)
    ) {
      return false
    }
    hasManagedBranch = true
    rest = nextIdx === -1 ? '' : afterThen.slice(nextIdx)
  }
  return hasManagedBranch
}

function isManagedPosixWrapperCommand(
  command: string,
  scriptNames: ReadonlySet<string>,
  agentName: string
): boolean {
  let rest = command.trim()
  if (rest.startsWith('/bin/sh -c ')) {
    const unwrapped = unquoteSinglePosixToken(rest.slice('/bin/sh -c '.length))
    if (!unwrapped) {
      return false
    }
    rest = unwrapped.trim()
  }
  for (const prefix of POSIX_WRAPPER_LEADING_PREFIXES) {
    rest = rest.replace(prefix, '')
  }

  if (isManagedPosixGuardedNativeCommand(rest, agentName)) {
    return true
  }

  const runtimeHomeMatch = rest.match(
    /^if\s+\[\s+-z\s+"\$\{HOME-\}"\s+\];\s+then\s+([\s\S]+?);\s+else\s+case\s+"\$\{OSTYPE-\}"\s+in\s+msys\*\|cygwin\*\|win32\*\)\s+([\s\S]+?)\s+;;\s+\*\)\s+(if\s+[\s\S]+?)\s+;;\s+esac;\s+fi$/
  )
  if (runtimeHomeMatch) {
    return (
      isOrcaRuntimeHomeFallback(runtimeHomeMatch[1]) &&
      isOrcaRuntimeHomeWindowsBranch(runtimeHomeMatch[2], scriptNames, agentName) &&
      isManagedPosixIfWrapper(runtimeHomeMatch[3], scriptNames)
    )
  }

  return isManagedPosixIfWrapper(rest, scriptNames)
}

/** True only when Orca owns the entire command string, never for composite user commands. */
export function isOwnedManagedHookCommand(
  command: string,
  scriptNames: ReadonlySet<string>,
  agentName: string
): boolean {
  return (
    isManagedDirectShellCommand(command, scriptNames) ||
    isManagedNativeExecutableCommand(command, agentName) ||
    isManagedWindowsCmdCommand(command, scriptNames, agentName) ||
    isManagedPowerShellEncodedCommand(command, scriptNames, agentName) ||
    // `shell: 'powershell'` entries carry the script unencoded.
    isManagedPowerShellScript(command, scriptNames, agentName) ||
    isManagedPosixWrapperCommand(command, scriptNames, agentName)
  )
}
