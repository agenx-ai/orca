import { useEffect, type MutableRefObject } from 'react'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { getFolderReposSettings } from '@/runtime/source-control/folder-repos/folder-repos-client'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { SettingsIdentity } from './folder-repos-cache'

const SETTINGS_RECHECK_MS = 5_000

/** Revalidates folder-repo settings while visible; a changed fingerprint rescans without Rescan. */
export function useFolderReposSettingsRecheck(args: {
  enabled: boolean
  rootKey: string | null
  folderWorktree: string | null
  target: RuntimeClientTarget | null
  runningToken: MutableRefObject<number | null>
  requestToken: MutableRefObject<number>
  settingsBaseline: MutableRefObject<SettingsIdentity | 'partial' | null>
  scopedSettingsChangeVersion: MutableRefObject<number>
  run: (force: boolean) => Promise<void>
}): void {
  const {
    enabled,
    rootKey,
    folderWorktree,
    target,
    runningToken,
    requestToken,
    settingsBaseline,
    scopedSettingsChangeVersion,
    run
  } = args
  useEffect(() => {
    if (!enabled || !rootKey || !folderWorktree || !target) {
      return
    }
    let closed = false
    let checking = false
    let checkedChangeVersion = scopedSettingsChangeVersion.current
    const check = (): void => {
      if (checking || runningToken.current !== null || document.visibilityState !== 'visible') {
        return
      }
      checking = true
      const token = requestToken.current
      const changeVersion = scopedSettingsChangeVersion.current
      void getFolderReposSettings(target, folderWorktree)
        .then((settings) => {
          if (closed || token !== requestToken.current) {
            return
          }
          // Without scan dependencies the host can only fingerprint the root settings.
          const needsScopeScan =
            checkedChangeVersion !== changeVersion && settings.fingerprint.startsWith('unscanned:')
          checkedChangeVersion = changeVersion
          const previous = settingsBaseline.current
          const baseline = previous === 'partial' ? null : previous
          // Older hosts omit the real root; their fingerprint alone decides.
          const folderPath = settings.folderPath ?? baseline?.folderPath
          if (
            !needsScopeScan &&
            baseline?.fingerprint === settings.fingerprint &&
            baseline.folderPath === folderPath
          ) {
            return
          }
          settingsBaseline.current = {
            fingerprint: settings.fingerprint,
            ...(folderPath !== undefined ? { folderPath } : {})
          }
          // A stopped cold scan uses its first observation as a baseline; an ordinary error can retry.
          if (previous !== 'partial' || needsScopeScan) {
            void run(false)
          }
        })
        .catch(() => undefined)
        .finally(() => {
          checking = false
        })
    }
    const stop = installWindowVisibilityInterval({ run: check, intervalMs: SETTINGS_RECHECK_MS })
    return () => {
      closed = true
      stop()
    }
  }, [
    enabled,
    folderWorktree,
    requestToken,
    rootKey,
    run,
    runningToken,
    scopedSettingsChangeVersion,
    settingsBaseline,
    target
  ])
}
