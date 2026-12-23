import type { BrowserWindow } from 'electron'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Store } from '../../../persistence/loading-store/store'
import {
  getRepoExecutionHostId,
  getRepoRoutingConnectionId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { isWslBackedPath } from '../../../wsl/filesystem/wsl-mapped-drive-last-known'
import { setFolderRepoGitUpgradeWakeListener } from './folder-repo-git-upgrade-wake'
import type * as FolderRepoGitUpgradeModule from './folder-repo-git-upgrade'
import { hasLiveFullWindowOrFallback } from '../../../host/full-window-broadcast-port'

const INITIAL_PROBE_DELAY_MS = 2_000
const IDLE_BACKSTOP_MS = 30_000

let loadedModule: typeof FolderRepoGitUpgradeModule | null = null
let pendingLoad: Promise<typeof FolderRepoGitUpgradeModule> | null = null
let activeContext: { store: Store; mainWindow: BrowserWindow | null; headless: boolean } | null =
  null
let probeTimer: ReturnType<typeof setTimeout> | null = null
let unsubscribeSettings: (() => void) | null = null

export function isAutoUpgradeFolderToGitEnabled(store: Store): boolean {
  return store.getSettings?.()?.autoUpgradeFolderToGit === true
}

// Local stat cannot observe SSH roots; WSL UNC roots follow their existing runtime watch policy.
export function isFolderRepoGitUpgradeCandidate(repo: Repo): boolean {
  return (
    isFolderRepo(repo) &&
    !repo.hadGitWorktreeCatalog &&
    !repo.linkedFolderProjectId &&
    !getRepoRoutingConnectionId(repo) &&
    getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
    !isWslBackedPath(repo.path)
  )
}

function clearProbeTimer(): void {
  if (probeTimer) {
    clearTimeout(probeTimer)
    probeTimer = null
  }
}

function scheduleProbe(delayMs: number): void {
  clearProbeTimer()
  probeTimer = setTimeout(() => {
    probeTimer = null
    probeForCandidates()
  }, delayMs)
  probeTimer.unref?.()
}

/** A closed window parks the desktop watch unless another full window is live (F6); a headless host drops it and keeps going. */
export function isParkedOnClosedWindow(context: {
  mainWindow: BrowserWindow | null
  headless: boolean
}): boolean {
  if (context.headless) {
    if (context.mainWindow?.isDestroyed()) {
      context.mainWindow = null
    }
    return false
  }
  return !hasLiveFullWindowOrFallback(context.mainWindow)
}

function pauseActiveWatch(): void {
  clearProbeTimer()
  if (loadedModule) {
    loadedModule.stopFolderRepoGitUpgradeWatch()
  }
  setFolderRepoGitUpgradeWakeListener(null)
}

function probeForCandidates(): void {
  clearProbeTimer()
  if (
    loadedModule ||
    pendingLoad ||
    !activeContext ||
    !isAutoUpgradeFolderToGitEnabled(activeContext.store)
  ) {
    return
  }
  if (isParkedOnClosedWindow(activeContext)) {
    return
  }
  if (!activeContext.store.getRepos().some(isFolderRepoGitUpgradeCandidate)) {
    scheduleProbe(IDLE_BACKSTOP_MS)
    return
  }
  pendingLoad = import('./folder-repo-git-upgrade')
  void pendingLoad
    .then((mod) => {
      loadedModule = mod
      pendingLoad = null
      if (
        !activeContext ||
        !isAutoUpgradeFolderToGitEnabled(activeContext.store) ||
        isParkedOnClosedWindow(activeContext)
      ) {
        return
      }
      mod.startFolderRepoGitUpgradeWatch(activeContext.store, activeContext.mainWindow, {
        headless: activeContext.headless
      })
    })
    .catch((error) => {
      pendingLoad = null
      console.warn('[folder-repo-git-upgrade] failed to load watch:', error)
      if (
        activeContext &&
        isAutoUpgradeFolderToGitEnabled(activeContext.store) &&
        !isParkedOnClosedWindow(activeContext)
      ) {
        scheduleProbe(IDLE_BACKSTOP_MS)
      }
    })
}

function startWatchForActiveContext(immediateProbe: boolean): void {
  if (
    !activeContext ||
    !isAutoUpgradeFolderToGitEnabled(activeContext.store) ||
    isParkedOnClosedWindow(activeContext)
  ) {
    return
  }
  if (loadedModule) {
    loadedModule.startFolderRepoGitUpgradeWatch(activeContext.store, activeContext.mainWindow, {
      headless: activeContext.headless
    })
    return
  }
  setFolderRepoGitUpgradeWakeListener(() => {
    probeForCandidates()
  })
  if (!pendingLoad) {
    if (immediateProbe) {
      probeForCandidates()
    } else {
      // Avoid store reads on attach; defer the initial candidate check to match the eager poller.
      scheduleProbe(INITIAL_PROBE_DELAY_MS)
    }
  }
}

function bindSettingsSubscription(store: Store): void {
  unsubscribeSettings?.()
  unsubscribeSettings =
    store.onSettingsChanged?.((updates) => {
      if (!('autoUpgradeFolderToGit' in updates) || !activeContext) {
        return
      }
      if (isAutoUpgradeFolderToGitEnabled(activeContext.store)) {
        startWatchForActiveContext(true)
      } else {
        pauseActiveWatch()
      }
    }) ?? null
}

/** `mainWindow` is null on a headless serve host: the watch still upgrades and notifies paired clients. */
export function startLazyFolderRepoGitUpgradeWatch(
  store: Store,
  mainWindow: BrowserWindow | null
): void {
  if (mainWindow !== null && !hasLiveFullWindowOrFallback(mainWindow)) {
    return
  }
  activeContext = {
    store,
    // A window that closed before this start would make the watch refuse it; keep only a live one.
    mainWindow:
      mainWindow ??
      (activeContext?.mainWindow?.isDestroyed() ? null : (activeContext?.mainWindow ?? null)),
    headless: mainWindow === null || activeContext?.headless === true
  }
  bindSettingsSubscription(store)
  if (!isAutoUpgradeFolderToGitEnabled(store)) {
    pauseActiveWatch()
    return
  }
  startWatchForActiveContext(false)
}

export function stopLazyFolderRepoGitUpgradeWatch(): void {
  activeContext = null
  unsubscribeSettings?.()
  unsubscribeSettings = null
  pauseActiveWatch()
}
