import { COPILOT_EVENTS } from '../../../copilot/copilot-managed-hook-definitions'
import {
  isManagedScriptPathValue,
  isNativeInvocationArgs,
  NATIVE_EXE_SUFFIX,
  parseNativeWindowsGuardedCmd
} from './managed-hook-command-native-ownership'
import { parseWindowsGuardedCmdHookCommandDetails } from './windows-guarded-cmd-hook-command'
import { WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME } from './windows-native-hook-executable'

const COPILOT_EVENT_SET: ReadonlySet<string> = new Set(COPILOT_EVENTS)
const WINDOWS_CMD_CODEX_LAUNCHER =
  /^(?:[^\s;&|<>\r\n"']*[\\/])?cmd(?:\.exe)?\s+--%\s+\/d\s+\/v:off\s+\/c\s+@"([^"\r\n]+)"(?:\s+(.+))?$/i
const WINDOWS_CMD_DIRECT_LAUNCHER =
  /^(?:[^\s;&|<>\r\n"']*[\\/])?cmd(?:\.exe)?\s+\/d\s+\/c\s+([^\s;&|<>\r\n"']+)(?:\s+(.+))?$/i
const STRICT_ORCA_NATIVE_EXE = new RegExp(
  `^(?:[A-Za-z]:\\/+|\\/+)(?:[^/\\r\\n]+\\/+)*\\.orca\\/agent-hooks\\/${WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME.replaceAll('.', '\\.')}$`,
  'i'
)

export const isAllowedBatchArg = (agent: string, arg: string | undefined): boolean =>
  arg === undefined || (agent === 'copilot' && COPILOT_EVENT_SET.has(arg))

function isNativeExeInvocation(path: string, args: string | undefined, agentName: string): boolean {
  return (
    NATIVE_EXE_SUFFIX.test(path.replaceAll('\\', '/')) &&
    isNativeInvocationArgs(args ? args.trim().split(/\s+/) : [], agentName)
  )
}

export function isManagedWindowsCmdCommand(
  command: string,
  scriptNames: ReadonlySet<string>,
  agentName: string
): boolean {
  const trimmed = command.trim()
  const guarded = parseWindowsGuardedCmdHookCommandDetails(trimmed)
  if (guarded !== null) {
    if (STRICT_ORCA_NATIVE_EXE.test(guarded.scriptPath.replaceAll('\\', '/'))) {
      return guarded.args.length === 1 && guarded.args[0] === agentName
    }
    return (
      isManagedScriptPathValue(guarded.scriptPath, scriptNames) &&
      guarded.args.length <= 1 &&
      isAllowedBatchArg(agentName, guarded.args[0])
    )
  }
  const nativeGuarded = parseNativeWindowsGuardedCmd(trimmed)
  if (nativeGuarded !== null) {
    return isNativeInvocationArgs(nativeGuarded.args, agentName)
  }
  const codexMatch = trimmed.match(WINDOWS_CMD_CODEX_LAUNCHER)
  if (codexMatch) {
    const [, path, extra] = codexMatch
    return isManagedScriptPathValue(path, scriptNames)
      ? extra === undefined
      : isNativeExeInvocation(path, extra, agentName)
  }
  const directMatch = trimmed.match(WINDOWS_CMD_DIRECT_LAUNCHER)
  if (!directMatch) {
    return false
  }
  const [, path, extra] = directMatch
  return isManagedScriptPathValue(path, scriptNames)
    ? isAllowedBatchArg(agentName, extra?.trim())
    : isNativeExeInvocation(path, extra, agentName)
}
