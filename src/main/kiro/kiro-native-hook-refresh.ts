import { join } from 'node:path'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { anyHookPathExists } from '../agent-hooks/installation/scripts/hook-path-presence'
import {
  isNativeHookExecutableAvailable,
  publishBundledNativeHookExecutable
} from '../agent-hooks/installation/scripts/native-hook-publish'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import {
  getKiroAgentsDir,
  getKiroLegacyManagedCommandMatcher,
  getKiroLegacyScriptPaths,
  getKiroManagedCommandMatcher,
  getKiroManagedScriptPath,
  getKiroNativeCommand,
  getKiroStandaloneNativeCommand,
  readManagedKiroHookEvents,
  serializeKiroAgentConfig,
  upgradeKiroAgentHooks
} from './hook-settings'
import { inspectKiroStandaloneHooksFile, upgradeKiroStandaloneHooks } from './standalone-hooks'
import { getManagedScript, getNativeExecutablePath } from './hook-script'
import { readLocalAgentFiles } from './kiro-hook-status'

function readManagedState() {
  const files = readLocalAgentFiles(getKiroAgentsDir())
  const configs = (files ?? []).flatMap((file) => ('error' in file ? [] : [file]))
  const isLegacy = getKiroLegacyManagedCommandMatcher()
  const legacyFiles = configs.filter(
    (file) => readManagedKiroHookEvents(file.config, isLegacy).size > 0
  )
  const standalone = inspectKiroStandaloneHooksFile()
  const isManaged = getKiroManagedCommandMatcher()
  return {
    legacyFiles,
    standalone,
    anyManaged:
      standalone.anyManaged ||
      configs.some((file) => readManagedKiroHookEvents(file.config, isManaged).size > 0)
  }
}

export async function refreshKiroManagedScripts(): Promise<void> {
  const scriptPath = getKiroManagedScriptPath()
  const nativeExecutablePath = getNativeExecutablePath()
  const legacyScriptsPresent = await anyHookPathExists(getKiroLegacyScriptPaths())
  const bundledAvailable = await isNativeHookExecutableAvailable(nativeExecutablePath)
  if (!bundledAvailable) {
    await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
    return
  }
  const available = await publishBundledNativeHookExecutable(nativeExecutablePath, {
    createMissing: legacyScriptsPresent || readManagedState().anyManaged
  })
  if (!available) {
    await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
    return
  }
  // Publishing awaits, so only a read made after it may be written back.
  const { legacyFiles, standalone, anyManaged } = readManagedState()
  if (!anyManaged) {
    if (legacyScriptsPresent) {
      await refreshManagedScriptIfPresent(scriptPath, getManagedScript())
    }
    return
  }
  for (const file of legacyFiles) {
    const next = upgradeKiroAgentHooks(file.config, getKiroNativeCommand(nativeExecutablePath))
    writeHooksJson(join(getKiroAgentsDir(), file.fileName), next, {
      serialized: serializeKiroAgentConfig(next),
      preserveMode: true
    })
  }
  if (standalone.legacyManaged) {
    upgradeKiroStandaloneHooks(getKiroStandaloneNativeCommand(nativeExecutablePath))
  }
}
