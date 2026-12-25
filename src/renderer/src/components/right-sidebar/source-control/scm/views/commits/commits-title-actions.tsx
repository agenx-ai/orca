import React from 'react'
import { SquareArrowOutUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { gitGraphUpdateMessage, openGitGraph } from '@/lib/source-control/graph/git-graph-tab'
import { toSourceControlRowOpenEvent } from '../../../listing/split-open'
import { useGitGraphSupport } from '../../../sync/git-graph-open-button'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { ScmViewTitleActionsProps } from '../scm-view-registry'
import { ScmViewRepoScope } from '../scm-view-repo-scope'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'

function OpenGitGraphButton({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const t = useTranslate()
  const { support } = useGitGraphSupport(repo.worktreeId, true, repo.executionHostId)
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const label = t('sourceControl.views.openGitGraph', 'Open Git Graph')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-5"
            data-testid="scm-views-open-git-graph"
            aria-label={label}
            disabled={support !== true}
            onClick={(event) => {
              const openEvent = toSourceControlRowOpenEvent(event)
              void openGitGraph(
                repo.worktreeId,
                () => resolveSplitTargetGroupId(openEvent),
                undefined,
                repo.executionHostId
              )
            }}
          >
            <SquareArrowOutUpRight className="size-3.5" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {support === false
          ? gitGraphUpdateMessage(repo.worktreeId, t, repo.executionHostId)
          : label}
      </TooltipContent>
    </Tooltip>
  )
}

/** Commits header: Open Git Graph for the active repository. */
export function CommitsTitleActions({
  activeRepo
}: ScmViewTitleActionsProps): React.JSX.Element | null {
  if (!activeRepo) {
    return null
  }
  return (
    <ScmViewRepoScope key={activeRepo.key} repo={activeRepo}>
      <OpenGitGraphButton repo={activeRepo} />
    </ScmViewRepoScope>
  )
}
