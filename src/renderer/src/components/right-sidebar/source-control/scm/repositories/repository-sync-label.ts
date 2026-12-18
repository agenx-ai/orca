import type { ScmStatusBarSync } from '@/components/status-bar/scm-repo-status-view'
import type { Translate } from '@/i18n/use-translate'

/** The Source Control primary button's copy for the same action, as the status bar uses. */
export function syncLabel(sync: ScmStatusBarSync, t: Translate): string {
  return sync.action === 'publish'
    ? t('sourceControl.repositories.publishBranch', 'Publish Branch')
    : sync.action === 'force_push'
      ? t('auto.components.right.sidebar.source.control.primary.action.390abeab93', 'Force Push')
      : t('sourceControl.repositories.syncChanges', 'Synchronize Changes')
}
