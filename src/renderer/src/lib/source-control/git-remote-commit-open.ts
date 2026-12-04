import { translate } from '@/i18n/i18n'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { parseFolderNestedGitSelector } from '../../../../shared/folder-workspaces/folder-nested-git'

/**
 * Opens a hosted commit page in the browser of the workspace that shows the repository, or in the
 * system browser where that workspace has no built-in browser.
 */
export async function openGitRemoteCommitPage(workspaceId: string, url: string): Promise<void> {
  // Nested folder repos have no tab strip of their own; their folder workspace hosts the page.
  const placementId = parseFolderNestedGitSelector(workspaceId)?.folderSelector ?? workspaceId
  openAppHttpLink(url, { worktreeId: placementId, destination: 'orca' })
}

/** Browser-open failures carry their diagnostic in the innermost `cause`; outer messages are generic. */
export function gitRemoteCommitOpenFailureMessage(error: unknown): string {
  let innermost = error
  while (innermost instanceof Error && innermost.cause instanceof Error) {
    innermost = innermost.cause
  }
  const reason = innermost instanceof Error ? innermost.message : String(innermost)
  return translate(
    'sourceControl.views.inlineActions.openRemoteFailed',
    'Failed to open commit in browser: {{reason}}',
    { reason }
  )
}
