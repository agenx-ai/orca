import {
  getInstalledNativeHookExecutablePath,
  getNativeHookAgent,
  getNativeHookExecutableName,
  POSIX_NATIVE_HOOK_EXECUTABLE_NAME,
  resolveBundledNativeHookExecutable,
  WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME
} from './native-hook-executable'

export {
  getInstalledNativeHookExecutablePath,
  getNativeHookAgent,
  getNativeHookExecutableName,
  POSIX_NATIVE_HOOK_EXECUTABLE_NAME,
  WINDOWS_NATIVE_HOOK_EXECUTABLE_NAME
}

export function getWindowsNativeHookAgent(scriptPath: string): string {
  return getNativeHookAgent(scriptPath)
}

/** CLI hosts have no bundled binary; dev paths may resolve without a file, so installers check existence. */
export function resolveBundledWindowsNativeHookExecutable(): string | null {
  return process.platform === 'win32' ? resolveBundledNativeHookExecutable() : null
}
