import { readHooksJsonWithRaw } from '../agent-hooks/installation/configuration/hooks-json-read'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import { createManagedCommandMatcher } from '../agent-hooks/installation/commands/managed-hook-command-matching'
import { upgradeManagedHookEvents } from '../agent-hooks/installation/commands/managed-hook-command-upgrade'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import {
  getGrokManagedScript,
  getGrokManagedScriptFileName,
  getGrokManagedScriptPath,
  getGrokNativeCommand
} from './grok-hook-script'
import { registerGrokHookOwner, unregisterGrokHookOwnerSync } from './grok-hook-owners'
import {
  getGrokConfigPath,
  getGrokLegacyScriptPaths,
  getGrokNativeExecutablePath,
  readGrokHookConfigRawSync,
  scanManagedGrokHooks
} from './grok-hook-status'

export async function refreshGrokManagedScripts(): Promise<void> {
  const configPath = getGrokConfigPath()
  const scriptPath = getGrokManagedScriptPath()
  const isManagedCommand = createManagedCommandMatcher(getGrokManagedScriptFileName())
  const snapshot = readHooksJsonWithRaw(configPath)
  const config = snapshot.config
  const scan = config
    ? scanManagedGrokHooks(config, isManagedCommand)
    : { any: false, legacy: false }
  const legacyScriptsPresent = await anyHookPathExists(getGrokLegacyScriptPaths())
  const nativeExecutablePath = getGrokNativeExecutablePath()
  const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
  if (!bundledAvailable) {
    await refreshManagedScriptIfPresent(scriptPath, getGrokManagedScript())
    return
  }
  const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
    createMissing: legacyScriptsPresent || scan.any
  })
  if (!available || !config) {
    if (legacyScriptsPresent) {
      await refreshManagedScriptIfPresent(scriptPath, getGrokManagedScript())
    }
    return
  }
  if (!scan.any) {
    if (legacyScriptsPresent) {
      await refreshManagedScriptIfPresent(scriptPath, getGrokManagedScript())
    }
    return
  }
  if (scan.legacy) {
    if (readGrokHookConfigRawSync(configPath) !== snapshot.raw) {
      return
    }
    const ownsWindowsHook = process.platform === 'win32'
    try {
      if (ownsWindowsHook) {
        registerGrokHookOwner()
      }
      writeHooksJson(configPath, {
        ...config,
        hooks: upgradeManagedHookEvents(
          config.hooks ?? {},
          () => getGrokNativeCommand(nativeExecutablePath),
          isManagedCommand
        )
      })
    } catch (error) {
      if (ownsWindowsHook) {
        unregisterGrokHookOwnerSync()
      }
      throw error
    }
  }
}
