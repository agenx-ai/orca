import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { useAppStoreKey, useAppStoreFields } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { formatShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { useModalReturnFocus } from '@/lib/pane-manager/pane-focus/useModalReturnFocus'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { shortcutPlatform } from '../../app-shell/chrome/app-window-chrome'
import {
  listCommandPaletteCommands,
  runCommandPaletteCommand,
  type CommandPaletteCommand
} from './command-palette-commands'
import { filterCommandPaletteItem } from './command-palette-search'
import { useCommandPaletteHistory } from './command-palette-history'
import {
  captureCommandPaletteTarget,
  NO_COMMAND_PALETTE_TARGET,
  type CommandPaletteTarget
} from './command-palette-target'
import type { KeybindingOverrides } from '../../../../shared/keybindings/types'

function FooterKey({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="rounded-full border border-border/60 bg-muted/35 px-2 py-0.5 text-[10px] font-medium text-foreground/85">
      {children}
    </span>
  )
}

function CommandRow({
  command,
  overrides,
  onSelect
}: {
  command: CommandPaletteCommand
  overrides: KeybindingOverrides
  onSelect: (command: CommandPaletteCommand) => void
}): React.JSX.Element {
  const [shortcut] = formatShortcutKeyComboDetails(command.id, overrides)
  return (
    <CommandItem value={command.id} keywords={command.keywords} onSelect={() => onSelect(command)}>
      <span className="min-w-0 truncate text-foreground">{command.title}</span>
      <span className="min-w-0 shrink-0 truncate text-xs text-muted-foreground">
        {command.group}
      </span>
      {shortcut ? (
        <ShortcutKeyCombo
          keys={shortcut.keys}
          doubleTap={shortcut.doubleTap}
          size="compact"
          className="ml-auto shrink-0"
        />
      ) : null}
    </CommandItem>
  )
}

/** VS Code's Show All Commands over Orca's keybinding actions; recently run commands come first. */
export default function CommandPalette(): React.JSX.Element {
  const t = useTranslate()
  const languageRevision = useUiLanguageRevision()
  const visible = useAppStoreKey('activeModal', (activeModal) => activeModal === 'command-palette')
  const initialQuery = useAppStoreFields(['activeModal', 'modalData'], (s) =>
    s.activeModal === 'command-palette' && typeof s.modalData.query === 'string'
      ? s.modalData.query
      : ''
  )
  const closeModal = appStoreActions.closeModal
  const overrides = useAppStoreKey('keybindings')
  const history = useCommandPaletteHistory()
  const [query, setQuery] = useState(initialQuery)
  const [target, setTarget] = useState<CommandPaletteTarget>(NO_COMMAND_PALETTE_TARGET)
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingRef = useRef<{
    command: CommandPaletteCommand
    target: CommandPaletteTarget
  } | null>(null)
  const { captureReturnFocusFrom } = useModalReturnFocus(visible, { preferCapturedElement: true })

  const [previousVisible, setPreviousVisible] = useState(visible)
  if (visible !== previousVisible) {
    setPreviousVisible(visible)
    if (visible) {
      setQuery(initialQuery)
    }
  }

  // Kept while hidden so the list does not empty during the close animation.
  const floatingTargeted = target.floating
  const editorTargeted = target.editor !== null
  const terminalTargeted = target.terminal !== null
  const commands = useMemo(
    () =>
      listCommandPaletteCommands({
        platform: shortcutPlatform,
        overrides,
        webClient: isWebClientLocation(),
        floating: floatingTargeted,
        editor: editorTargeted,
        terminal: terminalTargeted,
        languageRevision
      }),
    [overrides, floatingTargeted, editorTargeted, terminalTargeted, languageRevision]
  )
  const recentIds = new Set(history)
  const recent = history.flatMap((id) => commands.filter((command) => command.id === id))
  const others = commands.filter((command) => !recentIds.has(command.id))

  // The palette's input takes focus once open, so read the surface it acts on first. Go to File
  // hands over the surface it opened from when it switches here; a browser page that had the key
  // names itself.
  const captureTarget = (): void => {
    const { returnFocusElement: handedOver, browserPageId } = useAppStore.getState().modalData
    const origin =
      handedOver instanceof HTMLElement && handedOver.isConnected
        ? handedOver
        : document.activeElement
    captureReturnFocusFrom(origin, typeof browserPageId === 'string' ? browserPageId : undefined)
    setTarget(captureCommandPaletteTarget(origin))
  }

  const choose = (command: CommandPaletteCommand): void => {
    pendingRef.current = { command, target }
    closeModal()
  }

  // Run two frames after closing, behind the return-focus restore, so the command acts on the
  // surface it was chosen for whatever the close animation takes.
  useEffect(() => {
    const pending = pendingRef.current
    if (visible || !pending) {
      return
    }
    pendingRef.current = null
    requestAnimationFrame(() =>
      requestAnimationFrame(() => runCommandPaletteCommand(pending.command, pending.target))
    )
  }, [visible])

  const renderRows = (rows: CommandPaletteCommand[]): React.ReactNode =>
    rows.map((command) => (
      <CommandRow key={command.id} command={command} overrides={overrides} onSelect={choose} />
    ))

  const handleOpenAutoFocus = (event: Event): void => {
    captureTarget()
    const input = inputRef.current
    if (!input) {
      return
    }
    // Place the caret at the end so typing continues after a preserved `>` prefix.
    event.preventDefault()
    input.focus()
    const end = input.value.length
    input.setSelectionRange(end, end)
  }

  return (
    <CommandDialog
      open={visible}
      onOpenChange={(open) => {
        if (!open) {
          closeModal()
        }
      }}
      commandProps={{ filter: filterCommandPaletteItem }}
      onOpenAutoFocus={handleOpenAutoFocus}
      onCloseAutoFocus={(event) => event.preventDefault()}
      title={t('commandPalette.title', 'Show All Commands')}
      description={t('commandPalette.description', 'Search for a command to run')}
    >
      <CommandInput
        ref={inputRef}
        placeholder={t('commandPalette.placeholder', 'Type the name of a command to run.')}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>
          {t('commandPalette.noMatchingCommands', 'No matching commands')}
        </CommandEmpty>
        {recent.length > 0 ? (
          <>
            <CommandGroup heading={t('commandPalette.recentlyUsed', 'recently used')}>
              {renderRows(recent)}
            </CommandGroup>
            <CommandGroup heading={t('commandPalette.otherCommands', 'other commands')}>
              {renderRows(others)}
            </CommandGroup>
          </>
        ) : (
          renderRows(others)
        )}
      </CommandList>
      <div className="flex items-center justify-end border-t border-border/60 px-3.5 py-2.5 text-[11px] text-muted-foreground/82">
        <div className="flex items-center gap-2">
          <FooterKey>{t('auto.components.QuickOpen.250e5b2dfb', 'Enter')}</FooterKey>
          <span>{t('commandPalette.run', 'Run')}</span>
          <FooterKey>{t('auto.components.QuickOpen.95fccbae88', 'Esc')}</FooterKey>
          <span>{t('auto.components.QuickOpen.73b2c581f1', 'Close')}</span>
          <FooterKey>↑↓</FooterKey>
          <span>{t('auto.components.QuickOpen.1dbd3f59ff', 'Move')}</span>
        </div>
      </div>
    </CommandDialog>
  )
}
