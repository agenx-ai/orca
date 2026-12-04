import { useEffect } from 'react'
import type { KeybindingPlatform } from '../../../../../../shared/keybindings/types'
import type { KeyboardHandlersDeps } from './terminal-keyboard-dependencies'
import { createTerminalKeyboardRuntime } from './terminal-keyboard-runtime'
import { createTerminalKeyboardEventHandlers } from './terminal-keyboard-event-handlers'
import { dispatchTerminalShortcutAction } from './terminal-keyboard-action-dispatch'
import { synchronizeTerminalKeyboardPane } from './terminal-keyboard-pane-resolution'
import { registerTerminalCommandTarget } from './terminal-command-targets'
import { isSyntheticCommandKeyEvent } from '@/lib/keyboard/synthetic-command-key-event'
import { prefetchLayoutCharacters } from '@/lib/keyboard-layout/layout-base-character'
import { useAppStore } from '@/store/index'

/**
 * Installs terminal-pane shortcuts on the tab keyboard scope.
 * Uses the shared shortcut policy before forwarding unmatched input to xterm
 * so configurable Orca actions remain consistent across local and SSH panes.
 */
export function useTerminalKeyboardShortcuts({
  tabId,
  worktreeId,
  isActive,
  keyboardScopeRef,
  managerRef,
  paneTransportsRef,
  panePtyBindingsRef,
  paneCwdRef,
  fallbackCwd,
  expandedPaneIdRef,
  setExpandedPane,
  restoreExpandedLayout,
  refreshPaneSizes,
  persistLayoutSnapshot,
  toggleExpandPane,
  setSearchOpen,
  focusSearchInput,
  onSearchSelectedText,
  onRequestClosePane,
  onClearPaneScrollback,
  onSetTitle,
  onClearPaneTitle,
  searchOpenRef,
  searchStateRef,
  macOptionAsAltRef,
  paneKittyKeyboardModesRef,
  keybindings,
  terminalShortcutPolicy = 'orca-first'
}: KeyboardHandlersDeps): void {
  useEffect(() => {
    if (!isActive) {
      return
    }

    const isMac = navigator.userAgent.includes('Mac')
    const isWindows = navigator.userAgent.includes('Windows')
    const shortcutPlatform: KeybindingPlatform = isMac ? 'darwin' : isWindows ? 'win32' : 'linux'

    // Prefetch async KeyboardLayoutMap before kitty Option encoding needs the base key.
    if (isMac) {
      prefetchLayoutCharacters()
    }

    // Character-key location cannot identify held Option side; track each modifier separately and clear on blur.
    const runtime = createTerminalKeyboardRuntime({
      tabId,
      worktreeId,
      isMac,
      isWindows,
      shortcutPlatform,
      keyboardScopeRef,
      managerRef,
      paneTransportsRef,
      panePtyBindingsRef,
      paneCwdRef,
      fallbackCwd,
      macOptionAsAltRef,
      paneKittyKeyboardModesRef,
      keybindings,
      terminalShortcutPolicy
    })
    const {
      optionKittyReleases,
      deferredNewlineSender,
      deferredChordSender,
      modifiedEnterChordOwner,
      observedEnterKeydownTimeStamps,
      onModifierDown
    } = runtime

    const handlerContext = {
      tabId,
      worktreeId,
      isActive,
      keyboardScopeRef,
      managerRef,
      paneTransportsRef,
      panePtyBindingsRef,
      paneCwdRef,
      fallbackCwd,
      expandedPaneIdRef,
      setExpandedPane,
      restoreExpandedLayout,
      refreshPaneSizes,
      persistLayoutSnapshot,
      toggleExpandPane,
      setSearchOpen,
      focusSearchInput,
      onSearchSelectedText,
      onRequestClosePane,
      onClearPaneScrollback,
      onSetTitle,
      onClearPaneTitle,
      searchOpenRef,
      searchStateRef,
      macOptionAsAltRef,
      paneKittyKeyboardModesRef,
      keybindings,
      terminalShortcutPolicy,
      ...runtime,
      isMac,
      isWindows,
      shortcutPlatform,
      getKeyboardSplitTelemetrySource: () =>
        useAppStore.getState().activeContextualTourId === 'workspace-agent-sessions'
          ? 'contextual_tour'
          : 'keyboard'
    }
    const eventHandlers = createTerminalKeyboardEventHandlers(handlerContext)
    // The command palette runs these actions on this tab directly. The event is never dispatched;
    // the key handlers call preventDefault on it only when they act, which reports the run.
    const unregisterCommandTarget = registerTerminalCommandTarget({
      tabId,
      getScope: () => keyboardScopeRef.current,
      run: (action, focusTarget) => {
        const manager = managerRef.current
        if (!manager) {
          return false
        }
        synchronizeTerminalKeyboardPane(manager, focusTarget)
        const event = new KeyboardEvent('keydown', { cancelable: true })
        dispatchTerminalShortcutAction(action, event, manager, {
          ...handlerContext,
          armNativeOnlyShortcut: () => {}
        })
        return event.defaultPrevented
      }
    })
    const { onKeyUp, onNativeOnlyShortcutCompanion, onNativeOnlyBeforeInput, onNativeOnlyBlur } =
      eventHandlers
    // A palette-pressed chord is for app owners; this pane runs palette actions directly above.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isSyntheticCommandKeyEvent(event)) {
        eventHandlers.onKeyDown(event)
      }
    }

    window.addEventListener('keydown', onModifierDown, { capture: true })
    window.addEventListener('keyup', onKeyUp, { capture: true })
    window.addEventListener('keydown', onKeyDown, { capture: true })
    window.addEventListener('keypress', onNativeOnlyShortcutCompanion, { capture: true })
    window.addEventListener('keyup', onNativeOnlyShortcutCompanion, { capture: true })
    window.addEventListener('beforeinput', onNativeOnlyBeforeInput, { capture: true })
    window.addEventListener('blur', onNativeOnlyBlur)
    return () => {
      unregisterCommandTarget()
      optionKittyReleases.clear()
      modifiedEnterChordOwner.clear()
      deferredNewlineSender.clearRedispatchedEnters()
      deferredChordSender.cancelPending()
      observedEnterKeydownTimeStamps.clear()
      window.removeEventListener('keydown', onModifierDown, { capture: true })
      window.removeEventListener('keyup', onKeyUp, { capture: true })
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      window.removeEventListener('keypress', onNativeOnlyShortcutCompanion, { capture: true })
      window.removeEventListener('keyup', onNativeOnlyShortcutCompanion, { capture: true })
      window.removeEventListener('beforeinput', onNativeOnlyBeforeInput, { capture: true })
      window.removeEventListener('blur', onNativeOnlyBlur)
    }
  }, [
    isActive,
    keyboardScopeRef,
    managerRef,
    paneTransportsRef,
    panePtyBindingsRef,
    paneCwdRef,
    fallbackCwd,
    expandedPaneIdRef,
    setExpandedPane,
    restoreExpandedLayout,
    refreshPaneSizes,
    persistLayoutSnapshot,
    toggleExpandPane,
    setSearchOpen,
    focusSearchInput,
    onSearchSelectedText,
    onRequestClosePane,
    onClearPaneScrollback,
    onSetTitle,
    onClearPaneTitle,
    searchOpenRef,
    searchStateRef,
    macOptionAsAltRef,
    paneKittyKeyboardModesRef,
    keybindings,
    terminalShortcutPolicy,
    tabId,
    worktreeId
  ])
}
