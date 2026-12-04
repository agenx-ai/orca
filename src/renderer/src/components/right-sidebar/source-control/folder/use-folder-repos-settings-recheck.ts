import { useEffect, type MutableRefObject } from 'react'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { getFolderReposSettings } from '@/runtime/source-control/folder-repos/folder-repos-client'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'

const SETTINGS_RECHECK_MS = 5_000

/** Revalidates folder-repo settings while visible; a changed fingerprint rescans without Rescan. */
export function useFolderReposSettingsRecheck(args: {
  enabled: boolean
  rootKey: string | null
  folderWorktree: string | null
  target: RuntimeClientTarget | null
  runningToken: MutableRefObject<number | null>
  settingsBaseline: MutableRefObject<{ fingerprint: string; folderPath?: string } | null>
  run: (force: boolean) => Promise<void>
}): void {
  const { enabled, rootKey, folderWorktree, target, runningToken, settingsBaseline, run } = args
  useEffect(() => {
    if (!enabled || !rootKey || !folderWorktree || !target) {
      return
    }
    let closed = false
    let checking = false
    const check = (): void => {
      if (checking || runningToken.current !== null || document.visibilityState !== 'visible') {
        return
      }
      checking = true
      void getFolderReposSettings(target, folderWorktree)
        .then((settings) => {
          const baseline = settingsBaseline.current
          // Older hosts omit the real root; their fingerprint alone decides.
          const folderPath = settings.folderPath ?? baseline?.folderPath
          if (
            closed ||
            (baseline?.fingerprint === settings.fingerprint && baseline.folderPath === folderPath)
          ) {
            return
          }
          settingsBaseline.current = {
            fingerprint: settings.fingerprint,
            ...(folderPath !== undefined ? { folderPath } : {})
          }
          // Also retries once after an initial scan failure, which leaves no baseline.
          void run(false)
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
  }, [enabled, folderWorktree, rootKey, run, runningToken, settingsBaseline, target])
}
