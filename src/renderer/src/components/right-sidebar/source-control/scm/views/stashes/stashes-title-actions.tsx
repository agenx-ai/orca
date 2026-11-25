import React, { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { GIT_STASH_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { FolderStashCreateForm } from '../../../folder/folder-stash-create-form'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { ScmViewTitleActionsProps } from '../scm-view-registry'
import { ScmViewRepoScope } from '../scm-view-repo-scope'
import { useStashActions } from './use-stash-actions'

function StashChangesButton({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const t = useTranslate()
  const actions = useStashActions(repo)
  const capable = useRuntimeTargetCapability(repo.target, GIT_STASH_RUNTIME_CAPABILITY)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [includeUntracked, setIncludeUntracked] = useState(false)
  const label = t('sourceControl.views.stashes.stashChanges', 'Stash Changes')
  const blocked =
    actions.blocked ??
    (capable === false
      ? t('sourceControl.views.stashes.hostUpgrade', 'Update Orca on the host to manage stashes.')
      : null)

  const submit = (): void => {
    void actions.create(message.trim(), includeUntracked).then((created) => {
      if (created) {
        setOpen(false)
        setMessage('')
      }
    })
  }

  return (
    <Popover open={open && blocked === null} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5"
                data-testid="scm-stashes-create"
                aria-label={blocked ? `${label}. ${blocked}` : label}
                disabled={blocked !== null}
              >
                <Plus className="size-3.5" />
              </Button>
            </PopoverTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {blocked ?? label}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-72 p-0">
        <div className="truncate px-2 pt-1.5 text-2xs text-muted-foreground">
          {t('sourceControl.views.stashes.stashIn', 'Stash changes in {{repo}}', {
            repo: repo.name
          })}
        </div>
        <FolderStashCreateForm
          busy={actions.busy || blocked !== null}
          message={message}
          includeUntracked={includeUntracked}
          onMessageChange={setMessage}
          onIncludeUntrackedChange={setIncludeUntracked}
          onCancel={() => setOpen(false)}
          onSubmit={submit}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Stashes header: Stash Changes (message, include untracked) in the active repository. */
export function StashesTitleActions({
  activeRepo
}: ScmViewTitleActionsProps): React.JSX.Element | null {
  if (!activeRepo) {
    return null
  }
  return (
    <ScmViewRepoScope key={activeRepo.key} repo={activeRepo}>
      <StashChangesButton repo={activeRepo} />
    </ScmViewRepoScope>
  )
}
