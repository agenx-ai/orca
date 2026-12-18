import React from 'react'
import { ALargeSmall, Replace } from 'lucide-react'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import { ToggleButton } from './SearchResultItems'
import {
  EXPLORER_QUERY_FIELD_CLASS,
  EXPLORER_QUERY_INPUT_CLASS
} from '../panel/explorer-query-field-class'

export type SearchReplaceRowProps = {
  open: boolean
  regionId: string
  replaceText: string
  preserveCase: boolean
  onReplaceTextChange: (value: string) => void
  onTogglePreserveCase: () => void
}

/** VS Code's replace input under the query; the query field owns the toggle that shows it. */
export function SearchReplaceRow({
  open,
  regionId,
  replaceText,
  preserveCase,
  onReplaceTextChange,
  onTogglePreserveCase
}: SearchReplaceRowProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <Collapsible open={open} data-ignore-file-explorer-keys="true">
      <CollapsibleContent id={regionId} animation="height">
        <div className="pt-2">
          <div className={EXPLORER_QUERY_FIELD_CLASS}>
            <Replace className="size-3.5 shrink-0 text-muted-foreground" />
            <ImeInput
              type="text"
              data-file-search-input="true"
              className={EXPLORER_QUERY_INPUT_CLASS}
              aria-label={t('fileSearch.replace.inputLabel', 'Replace')}
              placeholder={t('fileSearch.replace.placeholder', 'Replace')}
              value={replaceText}
              onChange={(e) => onReplaceTextChange(e.target.value)}
              spellCheck={false}
            />
            <ToggleButton
              active={preserveCase}
              onClick={onTogglePreserveCase}
              title={t('fileSearch.replace.preserveCase', 'Preserve Case')}
            >
              <ALargeSmall className="size-3.5" />
            </ToggleButton>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
