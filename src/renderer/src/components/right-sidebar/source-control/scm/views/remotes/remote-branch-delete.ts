import type { Translate } from '@/i18n/use-translate'
import { deleteRuntimeGitRemoteRef } from '@/runtime/source-control/git/runtime-git-remote-client'
import type { useScmViewConfirm } from '../scm-view-confirm-dialog'
import type { ScmViewWrite } from '../use-scm-view-write'

/** Delete Remote Branch from the Remotes and Branches views: confirms, then `git push --delete`. */
export async function deleteRemoteBranch(
  t: Translate,
  write: ScmViewWrite,
  confirm: ReturnType<typeof useScmViewConfirm>['confirm'],
  remote: string,
  name: string
): Promise<void> {
  const confirmed = await confirm({
    title: t('sourceControl.views.remotes.deleteBranchTitle', 'Delete this remote branch?'),
    description: t(
      'sourceControl.views.remotes.deleteBranchDescription',
      'The branch will be deleted on {{remote}} for everyone using it. Local branches are kept. This cannot be undone.',
      { remote }
    ),
    subject: `${remote}/${name}`,
    confirmLabel: t('sourceControl.views.remotes.deleteBranchConfirm', 'Delete Remote Branch'),
    destructive: true
  })
  if (!confirmed) {
    return
  }
  await write.run(
    (context) => deleteRuntimeGitRemoteRef(context, remote, { kind: 'branch', name }),
    t('sourceControl.views.remotes.branchDeleted', 'Deleted {{branch}} on {{remote}}.', {
      branch: name,
      remote
    }),
    t('sourceControl.views.remotes.actionFailed', 'Remote action failed.')
  )
}
