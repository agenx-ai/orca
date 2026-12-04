import { useCallback, useEffect, useRef, useState } from 'react'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  cancelFolderReposScan,
  getFolderReposScanProgress
} from '@/runtime/source-control/folder-repos/folder-repos-client'

const PROGRESS_POLL_MS = 400
// Stop can reach the runtime before the scan RPC registers.
const CANCEL_RETRY_MS = 200
const CANCEL_RETRY_WINDOW_MS = 30_000

export type FolderReposScanProgress = {
  progress: number | null
  startPreflight: () => AbortSignal
  begin: (scanId: string) => void
  end: () => void
  cancel: () => void
}

/** Tracks the repositories found by the active folder scan so the panel can show progress and stop it. */
export function useFolderReposScanProgress(args: {
  target: RuntimeClientTarget | null
  folderWorktree: string | null
}): FolderReposScanProgress {
  const { target, folderWorktree } = args
  const [progress, setProgress] = useState<number | null>(null)
  const activeScanId = useRef<string | null>(null)
  const preflight = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const timer = useRef<number | null>(null)

  const stopPolling = useCallback((): void => {
    generation.current++
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    activeScanId.current = null
    setProgress(null)
  }, [])

  const end = useCallback((): void => {
    preflight.current?.abort()
    preflight.current = null
    stopPolling()
  }, [stopPolling])

  const startPreflight = useCallback((): AbortSignal => {
    end()
    const controller = new AbortController()
    preflight.current = controller
    return controller.signal
  }, [end])

  const begin = useCallback(
    (scanId: string): void => {
      if (!target || !folderWorktree) {
        return
      }
      preflight.current = null
      stopPolling()
      activeScanId.current = scanId
      const pollGeneration = generation.current
      setProgress(0)
      const poll = (): void => {
        void getFolderReposScanProgress(target, folderWorktree, scanId)
          .then((state) => {
            if (generation.current !== pollGeneration || !activeScanId.current) {
              return
            }
            if (state.active) {
              setProgress(state.reposFound)
            }
            timer.current = window.setTimeout(poll, PROGRESS_POLL_MS)
          })
          .catch(() => {
            if (generation.current === pollGeneration && activeScanId.current) {
              timer.current = window.setTimeout(poll, PROGRESS_POLL_MS)
            }
          })
      }
      poll()
    },
    [folderWorktree, stopPolling, target]
  )

  const cancel = useCallback((): void => {
    const scanId = activeScanId.current
    if (!target || !folderWorktree || !scanId) {
      preflight.current?.abort()
      return
    }
    const scanGeneration = generation.current
    const deadline = Date.now() + CANCEL_RETRY_WINDOW_MS
    const attempt = (): void => {
      if (generation.current !== scanGeneration) {
        return
      }
      const retry = (): void => {
        if (generation.current === scanGeneration && Date.now() < deadline) {
          window.setTimeout(attempt, CANCEL_RETRY_MS)
        }
      }
      void cancelFolderReposScan(target, folderWorktree, scanId)
        .then((result) => {
          if (!result.cancelled) {
            retry()
          }
        })
        .catch(retry)
    }
    attempt()
  }, [folderWorktree, target])

  useEffect(() => end, [folderWorktree, end, target])

  return { progress, startPreflight, begin, end, cancel }
}
