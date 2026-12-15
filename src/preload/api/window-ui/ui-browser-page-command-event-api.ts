import type { BrowserFindSource } from '../../../shared/browser/guest-lifecycle/browser-find-source'
import type {
  BrowserHistoryNavigateCommand,
  BrowserPageCommandTarget,
  BrowserPageTabShortcut
} from '../../../shared/browser/guest-lifecycle/browser-page-command-target'
import type { BrowserPageZoomCommand } from '../../../shared/browser/site-settings/browser-page-zoom'

export type CloseActiveTabPayload = { sourceId: string }

export type UiBrowserPageCommandEventApi = {
  onBrowserPageTabShortcut: (callback: (input: BrowserPageTabShortcut) => void) => () => void
  onToggleProjectsCollapse: (callback: () => void) => () => void
  onFocusBrowserAddressBar: (callback: (target: BrowserPageCommandTarget) => void) => () => void
  onShowBrowserHistory: (callback: (target: BrowserPageCommandTarget) => void) => () => void
  onFindInBrowserPage: (source: BrowserFindSource, callback: () => void) => () => void
  onReloadBrowserPage: (callback: (target: BrowserPageCommandTarget) => void) => () => void
  onBrowserHistoryNavigate: (
    callback: (command: BrowserHistoryNavigateCommand) => void
  ) => () => void
  onBrowserPagePointerDown: (callback: (target: BrowserPageCommandTarget) => void) => () => void
  onZoomBrowserPage: (callback: (command: BrowserPageZoomCommand) => void) => () => void
  onScrollBrowserPage?: (
    callback: (event: { browserPageId: string; deltaX: number; deltaY: number }) => void
  ) => () => void
  onHardReloadBrowserPage: (callback: (target: BrowserPageCommandTarget) => void) => () => void
  onCloseActiveTab: (callback: (payload?: CloseActiveTabPayload) => void) => () => void
}
