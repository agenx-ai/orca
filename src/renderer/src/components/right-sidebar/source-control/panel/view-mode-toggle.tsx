import React from 'react'
import { List, ListTree } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { SourceControlHeaderIconButton } from './header-icon-button'
import type { SourceControlViewMode } from '../../../../../../shared/ui-chrome/ui-chrome-types'

export function SourceControlViewModeToggle({
  panelActions,
  className
}: {
  panelActions: {
    sourceControlViewMode: SourceControlViewMode
    viewModeToggleDisabled: boolean
    onToggleViewMode: () => void
  }
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const isTree = panelActions.sourceControlViewMode === 'tree'
  return (
    <SourceControlHeaderIconButton
      icon={isTree ? List : ListTree}
      label={
        isTree
          ? t('auto.components.right.sidebar.SourceControl.a91f8e2b01', 'View as list')
          : t('auto.components.right.sidebar.SourceControl.b82e9f3c12', 'View as tree')
      }
      onClick={panelActions.onToggleViewMode}
      disabled={panelActions.viewModeToggleDisabled}
      className={className}
    />
  )
}
