import { publishBundledNativeHookExecutable } from './native-hook-publish'

/**
 * Copies the bundled Windows executable bytes unchanged to preserve Authenticode. `createMissing`
 * is only for callers whose own install proves ownership; a locked or missing copy keeps their fallback.
 */
export async function publishBundledWindowsNativeHookExecutable(
  destination: string,
  options: { createMissing: boolean }
): Promise<boolean> {
  return publishBundledNativeHookExecutable(destination, options)
}
