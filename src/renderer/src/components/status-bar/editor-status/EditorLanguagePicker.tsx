import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { ActiveTextEditor } from '@/components/editor/monaco/active-text-editor-registry'
import { setEditorLanguageOverride } from '@/components/editor/monaco/editor-language-override'
import { EDITOR_STATUS_ITEM_CLASS } from './editor-status-snapshot'

const AUTO_DETECT_VALUE = 'orca:auto-detect'

function languageName(active: ActiveTextEditor, languageId: string): string {
  return active.listLanguages().find((entry) => entry.id === languageId)?.aliases?.[0] ?? languageId
}

/** VS Code's Change Language Mode: a searchable list that sets this file's language for the session. */
export function EditorLanguagePicker({
  active,
  languageId
}: {
  active: ActiveTextEditor
  languageId: string
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  // The registered list is long; look the name up only when the language changes.
  const name = useMemo(() => languageName(active, languageId), [active, languageId])
  const languages = open
    ? active
        .listLanguages()
        .map((entry) => ({ id: entry.id, name: entry.aliases?.[0] ?? entry.id }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : []

  const choose = (value: string): void => {
    const modelUri = active.editor.getModel()?.uri.toString()
    if (modelUri) {
      setEditorLanguageOverride(modelUri, value === AUTO_DETECT_VALUE ? null : value)
    }
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button type="button" className={EDITOR_STATUS_ITEM_CLASS}>
              {name}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {t('editor.status.selectLanguageMode', 'Select Language Mode')}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="end"
        density="flush"
        className="w-72"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          active.editor.focus()
        }}
      >
        <Command>
          <CommandInput placeholder={t('editor.status.pickLanguage', 'Select Language Mode')} />
          <CommandList>
            <CommandEmpty>
              {t('editor.status.noMatchingLanguage', 'No matching languages.')}
            </CommandEmpty>
            <CommandItem
              value={AUTO_DETECT_VALUE}
              keywords={[t('editor.status.autoDetect', 'Auto Detect')]}
              onSelect={choose}
            >
              {t('editor.status.autoDetect', 'Auto Detect')}
            </CommandItem>
            {languages.map((language) => (
              <CommandItem
                key={language.id}
                value={language.id}
                keywords={[language.name]}
                onSelect={choose}
              >
                <Check
                  className={cn(
                    'size-3.5 shrink-0',
                    language.id === languageId ? 'opacity-100' : 'opacity-0'
                  )}
                />
                <span className="truncate">{language.name}</span>
                <span className="truncate text-muted-foreground">({language.id})</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
