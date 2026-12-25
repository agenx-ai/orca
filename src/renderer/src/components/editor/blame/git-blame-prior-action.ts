import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { useAppStore } from '@/store/index'
import type { GitHistoryItem } from '../../../../../shared/git/history/git-history-types'
import type { LineBlame } from './git-blame-line-store'

function hostName(git: RuntimeGitContext): string {
  if (git.target.kind === 'environment') {
    const { environmentId } = git.target
    return (
      useAppStore.getState().runtimeEnvironments?.find((entry) => entry.id === environmentId)
        ?.name ?? environmentId
    )
  }
  // The web client's files live on its server.
  return isWebClientLocation() ? window.location.host : ''
}

/** Blame prior to a change needs the line's previous revision and a host that blames revisions. */
export function blamePriorAction(
  git: RuntimeGitContext,
  line: Extract<LineBlame, { kind: 'commit' }>,
  item: GitHistoryItem | null,
  revisionBlame: boolean | null
): { disabledReason?: string } | undefined {
  if (!git.worktreeId) {
    return undefined
  }
  if (revisionBlame === false) {
    return {
      disabledReason: translate(
        'editor.gitBlame.hover.blamePriorUpdateHost',
        'Update Orca on {{host}} to open blame prior to this change',
        { host: hostName(git) }
      )
    }
  }
  if (revisionBlame === null) {
    const host = hostName(git)
    return {
      disabledReason: host
        ? translate('editor.gitBlame.hover.blamePriorHostOffline', '{{host}} is offline', { host })
        : translate('editor.gitBlame.hover.blamePriorOffline', 'Host is offline')
    }
  }
  if (line.origin?.previous) {
    return {}
  }
  return {
    disabledReason:
      item?.parentIds.length === 0
        ? translate('editor.gitBlame.hover.blamePriorRootCommit', 'This commit has no parent')
        : translate(
            'editor.gitBlame.hover.blamePriorFileAdded',
            'The file does not exist in the previous revision'
          )
  }
}
