import { isOrcaPosixCondition, unquoteSinglePosixToken } from './posix-condition-clauses'
import { POSIX_HOOK_ASYNC_FLAG } from './posix-hook-command'
import { parseOrcaRuntimeHomeCommand } from './runtime-home-hook-command'
import {
  isManagedPowerShellEncodedCommand,
  isManagedPowerShellScript,
  type PowerShellOwnershipDeps
} from './windows-powershell-hook-launcher'
import { HOOK_PARENT_CAPTURE } from '../scripts/hook-process-capture'
import {
  isManagedNativeExecutableCommand,
  isManagedPosixGuardedNativeCommand,
  isManagedScriptPathValue,
  isOrcaPosixFallback,
  NATIVE_EXE_SUFFIX
} from './managed-hook-command-native-ownership'
import {
  isAllowedBatchArg,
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

function isManagedDirectShellCommand(
  command: string,
  scriptNames: ReadonlySet<string>,
  exactRawPath?: string
): boolean {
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
  return exactRawPath !== undefined
    ? withoutShell === exactRawPath
    : isManagedScriptPath(withoutShell, scriptNames)
}

function isOrcaRuntimeHomeFallback(fallback: string): boolean {
  const s = fallback.trim()
  const pre = 'case "${OSTYPE-}" in msys*|cygwin*|win32*) '
  const i = s.startsWith(pre) && s.endsWith(' ;; esac') ? s.indexOf(' ;; *) ', pre.length) : -1
  return (
    i !== -1 &&
    isOrcaPosixFallback(s.slice(pre.length, i)) &&
    isOrcaPosixFallback(s.slice(i + 7, -8))
  )
}

function isManagedPosixIfWrapper(
  command: string,
  scriptNames: ReadonlySet<string>,
  exactRawPath?: string
): boolean {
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
    const nextIdx = afterThen.search(/; (?:elif|else) /)
    const body = nextIdx === -1 ? afterThen : afterThen.slice(0, nextIdx)
    const pathMatches =
      exactRawPath !== undefined
        ? (path: string) => path === exactRawPath
        : (path: string) => isManagedScriptPath(path, scriptNames)
    if (
      !isOrcaPosixCondition(condition, pathMatches) ||
      !isManagedDirectShellCommand(body, scriptNames, exactRawPath)
    ) {
      return false
    }
    hasManagedBranch = true
    rest = nextIdx === -1 ? '' : afterThen.slice(nextIdx)
  }
  return hasManagedBranch
}

function isManagedPosixWrapperCommand(command: string, deps: PowerShellOwnershipDeps): boolean {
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
  if (isManagedPosixGuardedNativeCommand(rest, deps.agentName)) {
    return true
  }
  const runtimeHome = parseOrcaRuntimeHomeCommand(rest)
  if (runtimeHome) {
    const [missing, winScript, psInv, psFb, winFb, posix, scriptBase] = runtimeHome
    const exactPosixOperand = `"\${HOME-}/.orca/agent-hooks/${scriptBase}.sh"`
    return (
      isOrcaRuntimeHomeFallback(missing) &&
      isManagedScriptPath(winScript, deps.scriptNames) &&
      isManagedPowerShellEncodedCommand(psInv, deps) &&
      isOrcaPosixFallback(psFb) &&
      isOrcaPosixFallback(winFb) &&
      isManagedPosixIfWrapper(posix, deps.scriptNames, exactPosixOperand)
    )
  }
  return isManagedPosixIfWrapper(rest, deps.scriptNames)
}

/** True only when Orca owns the entire command string, never for composite user commands. */
export function isOwnedManagedHookCommand(
  command: string,
  scriptNames: ReadonlySet<string>,
  agentName: string
): boolean {
  const deps: PowerShellOwnershipDeps = {
    scriptNames,
    agentName,
    nativeExeSuffix: NATIVE_EXE_SUFFIX,
    isManagedScriptPathValue,
    isAllowedBatchArg
  }
  return (
    isManagedDirectShellCommand(command, scriptNames) ||
    isManagedNativeExecutableCommand(command, agentName) ||
    isManagedWindowsCmdCommand(command, scriptNames, agentName) ||
    isManagedPowerShellEncodedCommand(command, deps) ||
    // `shell: 'powershell'` entries carry the script unencoded.
    isManagedPowerShellScript(command, deps) ||
    isManagedPosixWrapperCommand(command, deps)
  )
}
